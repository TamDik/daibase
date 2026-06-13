#!/usr/bin/env python3
"""Daibase AI エージェント用の Python ブリッジ。

ホストとは標準入出力の JSON Lines だけで通信し、Codex app-server 固有の
JSON-RPC protocol はこのモジュール内に閉じ込める。
"""

from __future__ import annotations

import json
import os
import subprocess
import sys
import threading
from typing import Any, Iterable


def emit(payload: dict[str, Any]) -> None:
    print(json.dumps(payload, ensure_ascii=False), flush=True)


def app_server_command() -> list[str]:
    return [os.environ.get("DAIBASE_CODEX", "codex"), "app-server"]


def build_prompt(message: dict[str, Any]) -> str:
    context = message.get("context") or {}
    location = context.get("location") or "未選択"
    namespace = context.get("namespaceName") or "未選択"
    return (
        "あなたは Daibase 内のコンテンツ編集エージェントです。"
        "コンテンツの参照・作成・更新には必ず daibase MCP server のツールを使ってください。"
        "シェルから namespace のファイルを直接編集しないでください。\n"
        f"現在の namespace: {namespace}\n"
        f"現在の location: {location}\n\n"
        f"ユーザー依頼:\n{message['prompt']}"
    )


def thread_start_params(message: dict[str, Any]) -> dict[str, Any]:
    return {
        "cwd": message["workspace"],
        "sandbox": "read-only",
        "approvalPolicy": "never",
        "config": {
            "model_reasoning_summary": "auto",
            "mcp_servers": {
                "daibase": {
                    "url": message["mcpUrl"],
                    "default_tools_approval_mode": "approve",
                }
            }
        },
    }


def account_payload(result: dict[str, Any]) -> dict[str, Any]:
    account = result.get("account")
    if not account:
        auth_type = "not_logged_in" if result.get("requiresOpenaiAuth") else "not_required"
        return {"type": "account", "authType": auth_type}

    account_type = account.get("type")
    if account_type == "chatgpt":
        return {
            "type": "account",
            "authType": "chatgpt",
            "email": account.get("email", ""),
            "plan": account.get("planType", "unknown"),
        }
    if account_type == "apiKey":
        return {"type": "account", "authType": "api_key"}
    if account_type == "amazonBedrock":
        return {"type": "account", "authType": "amazon_bedrock"}
    return {"type": "account", "authType": "unknown"}


def session_payload(result: dict[str, Any]) -> dict[str, Any]:
    thread = result.get("thread") or {}
    return {
        "type": "session",
        "threadId": thread.get("id"),
        "model": result.get("model"),
        "modelProvider": result.get("modelProvider"),
        "serviceTier": result.get("serviceTier"),
        "reasoningEffort": result.get("reasoningEffort"),
        "cwd": result.get("cwd"),
        "sandbox": format_sandbox(result.get("sandbox")),
        "approvalPolicy": format_approval_policy(result.get("approvalPolicy")),
        "instructionSources": result.get("instructionSources") or [],
    }


def rate_limits_payload(result: dict[str, Any]) -> dict[str, Any]:
    limits = result.get("rateLimits") or {}
    primary = limits.get("primary") or {}
    secondary = limits.get("secondary") or {}
    credits = limits.get("credits") or {}
    return {
        "type": "rate_limits",
        "primaryUsedPercent": primary.get("usedPercent"),
        "primaryWindowMinutes": primary.get("windowDurationMins"),
        "primaryResetsAt": primary.get("resetsAt"),
        "secondaryUsedPercent": secondary.get("usedPercent"),
        "secondaryWindowMinutes": secondary.get("windowDurationMins"),
        "secondaryResetsAt": secondary.get("resetsAt"),
        "creditsBalance": credits.get("balance") if credits.get("hasCredits") else None,
        "creditsUnlimited": credits.get("unlimited"),
    }


def login_started_payload(result: dict[str, Any]) -> dict[str, Any]:
    if result.get("type") != "chatgpt" or not result.get("authUrl") or not result.get("loginId"):
        raise RuntimeError("Codex did not return a ChatGPT login URL")
    return {
        "type": "account_login_started",
        "loginId": result["loginId"],
        "authUrl": result["authUrl"],
    }


def emit_account(server: "CodexAppServer") -> None:
    try:
        emit(server.read_account())
    except Exception as error:
        emit({"type": "account", "authType": "unknown"})
        emit({"type": "error", "message": f"Codex account could not be read: {error}"})


def emit_rate_limits(server: "CodexAppServer") -> None:
    try:
        emit(server.read_rate_limits())
    except Exception:
        # API keyや認証不要providerではrate limit APIが利用できない場合がある。
        pass


def emit_runtime_status(server: "CodexAppServer", workspace: str) -> None:
    try:
        emit(server.read_default_model(workspace))
    except Exception:
        emit(
            {
                "type": "session",
                "modelProvider": "openai",
                "cwd": workspace,
                "sandbox": "read-only",
                "approvalPolicy": "never",
                "instructionSources": [],
            }
        )


def normalize_notification(message: dict[str, Any]) -> Iterable[dict[str, Any]]:
    method = message.get("method")
    params = message.get("params") or {}
    if method == "thread/status/changed":
        status = params.get("status") or {}
        yield {"type": "thread_status", "status": status.get("type", "unknown")}
        return
    if method == "thread/tokenUsage/updated":
        usage = params.get("tokenUsage") or {}
        total = usage.get("total") or {}
        last = usage.get("last") or {}
        yield {
            "type": "token_usage",
            "totalTokens": total.get("totalTokens", 0),
            "inputTokens": total.get("inputTokens", 0),
            "cachedInputTokens": total.get("cachedInputTokens", 0),
            "outputTokens": total.get("outputTokens", 0),
            "reasoningOutputTokens": total.get("reasoningOutputTokens", 0),
            "lastTokens": last.get("totalTokens", 0),
            "modelContextWindow": usage.get("modelContextWindow"),
        }
        return
    if method == "account/rateLimits/updated":
        yield rate_limits_payload({"rateLimits": params.get("rateLimits") or {}})
        return
    if method == "item/mcpToolCall/progress":
        yield {
            "type": "activity",
            "activityId": params.get("itemId", "mcp-tool-call"),
            "activityType": "mcpToolCall",
            "status": "started",
            "title": params.get("message", "MCPツールを実行しています"),
        }
        return
    if method in {
        "item/commandExecution/outputDelta",
        "item/fileChange/outputDelta",
    }:
        yield {
            "type": "activity_output_delta",
            "activityId": params.get("itemId", "activity"),
            "delta": params.get("delta", ""),
        }
        return
    if method == "item/fileChange/patchUpdated":
        yield {
            "type": "activity",
            "activityId": params.get("itemId", "file-change"),
            "activityType": "fileChange",
            "status": "started",
            "title": file_change_title(params.get("changes") or [], False),
            "detail": {"changes": format_file_changes(params.get("changes") or [])},
        }
        return
    if method == "item/reasoning/summaryTextDelta":
        yield {
            "type": "reasoning_summary_delta",
            "reasoningId": params.get("itemId", "reasoning"),
            "delta": params.get("delta", ""),
        }
        return
    if method == "item/reasoning/textDelta":
        return
    if method == "item/agentMessage/delta":
        yield {
            "type": "assistant_delta",
            "messageId": params.get("itemId", "agent-message"),
            "delta": params.get("delta", ""),
        }
        return

    item = params.get("item") or {}
    item_type = item.get("type")
    if method == "item/started" and item_type == "reasoning":
        yield {
            "type": "reasoning_started",
            "reasoningId": item.get("id", "reasoning"),
        }
    elif method == "item/completed" and item_type == "reasoning":
        yield {
            "type": "reasoning_complete",
            "reasoningId": item.get("id", "reasoning"),
            "text": "\n\n".join(str(part) for part in item.get("summary", []) if part),
        }
    elif method == "item/completed" and item_type == "agentMessage":
        yield {
            "type": "assistant_complete",
            "messageId": item.get("id", "agent-message"),
            "text": item.get("text", ""),
        }
    elif item_type in {"agentMessage", "userMessage", "reasoning"}:
        return
    elif method in {"item/started", "item/completed"} and item_type:
        status = "started" if method == "item/started" else "completed"
        yield activity_payload(item, status)
    elif method == "turn/completed":
        yield {"type": "complete"}
    elif method == "error":
        error = params.get("error") or {}
        yield {"type": "error", "message": error.get("message", "Codex turn failed")}


def split_camel_case(value: str) -> str:
    result: list[str] = []
    for character in value:
        if character.isupper() and result:
            result.append(" ")
        result.append(character.lower())
    return "".join(result)


def format_sandbox(value: Any) -> str | None:
    if isinstance(value, str):
        return value
    if not isinstance(value, dict):
        return None
    sandbox_type = value.get("type")
    names = {
        "readOnly": "read-only",
        "workspaceWrite": "workspace-write",
        "dangerFullAccess": "danger-full-access",
        "externalSandbox": "external-sandbox",
    }
    return names.get(sandbox_type, sandbox_type)


def format_approval_policy(value: Any) -> str | None:
    if isinstance(value, str):
        return value
    if isinstance(value, dict) and "granular" in value:
        return "granular"
    return None


def activity_payload(item: dict[str, Any], status: str) -> dict[str, Any]:
    item_type = str(item.get("type") or "activity")
    completed = status != "started"
    detail: dict[str, Any] = {}

    if item_type == "mcpToolCall":
        tool = str(item.get("tool") or "MCPツール")
        title = f"{humanize_name(tool)}を実行{'しました' if completed else 'しています'}"
        detail = {
            "server": item.get("server"),
            "tool": item.get("tool"),
            "arguments": format_json(item.get("arguments")),
        }
        if item.get("result") is not None:
            detail["result"] = format_json(item["result"])
        if item.get("error") is not None:
            detail["error"] = format_json(item["error"])
    elif item_type == "commandExecution":
        command = str(item.get("command") or "コマンド")
        title = f"コマンドを実行{'しました' if completed else 'しています'}"
        detail = {
            "command": command,
            "cwd": item.get("cwd"),
        }
        if item.get("aggregatedOutput"):
            detail["output"] = item["aggregatedOutput"]
        if item.get("exitCode") is not None:
            detail["exitCode"] = item["exitCode"]
    elif item_type == "fileChange":
        changes = item.get("changes") or []
        title = file_change_title(changes, completed)
        detail = {"changes": format_file_changes(changes)}
    elif item_type == "webSearch":
        title = f"Webで「{item.get('query', '')}」を検索{'しました' if completed else 'しています'}"
        detail = {"query": item.get("query"), "action": format_json(item.get("action"))}
    elif item_type == "imageView":
        title = f"画像を確認{'しました' if completed else 'しています'}"
        detail = {"path": item.get("path")}
    elif item_type == "dynamicToolCall":
        tool = str(item.get("tool") or "ツール")
        title = f"{humanize_name(tool)}を実行{'しました' if completed else 'しています'}"
        detail = {"tool": tool, "arguments": format_json(item.get("arguments"))}
        if item.get("contentItems") is not None:
            detail["result"] = format_json(item["contentItems"])
    else:
        title = f"{split_camel_case(item_type)}を処理{'しました' if completed else 'しています'}"
        detail = {"item": format_json(item)}

    if item.get("durationMs") is not None:
        detail["durationMs"] = item["durationMs"]

    return {
        "type": "activity",
        "activityId": item.get("id") or f"{item_type}:{title}",
        "activityType": item_type,
        "status": item.get("status", status) if completed else status,
        "title": title,
        "detail": {key: value for key, value in detail.items() if value is not None},
    }


def humanize_name(value: str) -> str:
    return value.replace("_", " ").replace("-", " ")


def format_json(value: Any) -> str:
    return json.dumps(value, ensure_ascii=False, indent=2, sort_keys=True)


def file_change_title(changes: list[dict[str, Any]], completed: bool) -> str:
    suffix = "変更しました" if completed else "変更しています"
    return f"{len(changes)}件のファイルを{suffix}"


def format_file_changes(changes: list[dict[str, Any]]) -> str:
    parts: list[str] = []
    for change in changes:
        path = str(change.get("path") or "unknown")
        diff = change.get("diff")
        if not diff and isinstance(change.get("kind"), dict):
            diff = change["kind"].get("unifiedDiff")
        parts.append(f"{path}\n{diff or format_json(change.get('kind'))}")
    return "\n\n".join(parts)


class CodexAppServer:
    def __init__(self, workspace: str):
        self.process = subprocess.Popen(
            app_server_command(),
            cwd=workspace,
            stdin=subprocess.PIPE,
            stdout=subprocess.PIPE,
            stderr=subprocess.PIPE,
            text=True,
            bufsize=1,
            env=os.environ.copy(),
        )
        self.next_request_id = 1
        self.turn_completed = False
        self.stderr_lines: list[str] = []
        self.stderr_thread = threading.Thread(
            target=drain_stderr,
            args=(self.process.stderr, self.stderr_lines),
            daemon=True,
        )
        self.stderr_thread.start()
        try:
            self.request(
                "initialize",
                {"clientInfo": {"name": "daibase", "title": "Daibase", "version": "0.1.0"}},
            )
            self.send({"method": "initialized", "params": {}})
        except Exception:
            self.close()
            raise

    def send(self, message: dict[str, Any]) -> None:
        if self.process.stdin is None:
            raise RuntimeError("Codex app-server stdin is unavailable")
        self.process.stdin.write(json.dumps(message, ensure_ascii=False) + "\n")
        self.process.stdin.flush()

    def request(self, method: str, params: Any) -> dict[str, Any]:
        request_id = self.next_request_id
        self.next_request_id += 1
        self.send({"method": method, "id": request_id, "params": params})
        while True:
            message = self.read_message()
            if message.get("id") == request_id:
                if message.get("error"):
                    raise RuntimeError(message["error"].get("message", f"{method} failed"))
                return message.get("result") or {}
            self.handle_message(message)

    def start_thread(self, message: dict[str, Any]) -> str:
        result = self.request("thread/start", thread_start_params(message))
        thread_id = (result.get("thread") or {}).get("id")
        if not thread_id:
            raise RuntimeError("Codex app-server did not return a thread ID")
        emit(session_payload(result))
        return thread_id

    def read_account(self) -> dict[str, Any]:
        return account_payload(self.request("account/read", {"refreshToken": False}))

    def read_rate_limits(self) -> dict[str, Any]:
        return rate_limits_payload(self.request("account/rateLimits/read", None))

    def read_default_model(self, workspace: str) -> dict[str, Any]:
        result = self.request(
            "model/list", {"limit": 100, "includeHidden": False}
        )
        models = result.get("data") or []
        model = next((item for item in models if item.get("isDefault")), None)
        if model is None and models:
            model = models[0]
        model = model or {}
        return {
            "type": "session",
            "model": model.get("model") or model.get("id"),
            "modelProvider": "openai",
            "serviceTier": model.get("defaultServiceTier"),
            "reasoningEffort": model.get("defaultReasoningEffort"),
            "cwd": workspace,
            "sandbox": "read-only",
            "approvalPolicy": "never",
            "instructionSources": [],
        }

    def switch_account(self) -> None:
        self.request("account/logout", None)
        emit({"type": "account", "authType": "not_logged_in"})
        login = login_started_payload(
            self.request(
                "account/login/start",
                {"type": "chatgpt", "codexStreamlinedLogin": True},
            )
        )
        emit(login)
        self.wait_for_login(login["loginId"])
        emit_account(self)

    def wait_for_login(self, login_id: str) -> None:
        while True:
            message = self.read_message()
            if message.get("method") != "account/login/completed":
                self.handle_message(message)
                continue
            params = message.get("params") or {}
            if params.get("loginId") not in {None, login_id}:
                continue
            if not params.get("success"):
                raise RuntimeError(params.get("error") or "Codex login failed")
            return

    def run_turn(self, message: dict[str, Any], thread_id: str) -> None:
        self.turn_completed = False
        self.request(
            "turn/start",
            {
                "threadId": thread_id,
                "input": [{"type": "text", "text": build_prompt(message)}],
            },
        )
        while not self.turn_completed:
            notification = self.read_message()
            self.handle_message(notification)

    def read_message(self) -> dict[str, Any]:
        if self.process.stdout is None:
            raise RuntimeError("Codex app-server stdout is unavailable")
        line = self.process.stdout.readline()
        if not line:
            stderr = "\n".join(self.stderr_lines).strip()
            raise RuntimeError(stderr or "Codex app-server exited unexpectedly")
        return json.loads(line)

    def handle_message(self, message: dict[str, Any]) -> None:
        if "method" in message and "id" in message:
            self.send(
                {
                    "id": message["id"],
                    "error": {"code": -32601, "message": "Interactive approval is not supported"},
                }
            )
            return
        if message.get("method") == "turn/completed":
            self.turn_completed = True
        for payload in normalize_notification(message):
            emit(payload)

    def close(self) -> None:
        if self.process.stdin is not None:
            self.process.stdin.close()
        if self.process.poll() is None:
            self.process.terminate()
        try:
            self.process.wait(timeout=2)
        except subprocess.TimeoutExpired:
            self.process.kill()
            self.process.wait(timeout=2)
        self.stderr_thread.join(timeout=1)


def drain_stderr(stream: Any, lines: list[str]) -> None:
    if stream is None:
        return
    for line in stream:
        lines.append(line.rstrip("\n"))


def main() -> None:
    emit({"type": "ready"})
    server: CodexAppServer | None = None
    thread_id: str | None = None
    runtime_workspace: str | None = None
    try:
        for line in sys.stdin:
            try:
                message = json.loads(line)
            except Exception as error:
                emit({"type": "error", "message": str(error)})
                continue
            message_type = message.get("type")
            if message_type not in {"configure", "account_switch", "prompt"}:
                continue
            if message_type == "configure":
                try:
                    if server is not None:
                        server.close()
                    server = CodexAppServer(message["workspace"])
                    runtime_workspace = message["workspace"]
                    thread_id = None
                    emit_account(server)
                    emit_rate_limits(server)
                    emit_runtime_status(server, runtime_workspace)
                except Exception as error:
                    emit({"type": "account", "authType": "unknown"})
                    emit({"type": "error", "message": str(error)})
                continue
            if message_type == "account_switch":
                try:
                    if server is None:
                        raise RuntimeError("Codex app-server is not ready")
                    thread_id = None
                    server.switch_account()
                except Exception as error:
                    emit({"type": "error", "message": str(error)})
                    if server is not None:
                        emit_account(server)
                continue
            emit({"type": "status", "status": "running"})
            try:
                if server is None or runtime_workspace != message["workspace"]:
                    if server is not None:
                        server.close()
                    server = CodexAppServer(message["workspace"])
                    runtime_workspace = message["workspace"]
                    emit_account(server)
                    emit_rate_limits(server)
                    emit_runtime_status(server, runtime_workspace)
                    thread_id = None
                if thread_id is None:
                    thread_id = server.start_thread(message)
                assert thread_id is not None
                server.run_turn(message, thread_id)
            except Exception as error:  # 1 ターンの失敗後も次の依頼を受け付ける。
                emit({"type": "error", "message": str(error)})
            finally:
                emit({"type": "status", "status": "idle"})
    finally:
        if server is not None:
            server.close()


if __name__ == "__main__":
    main()
