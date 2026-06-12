#!/usr/bin/env python3
"""Daibase AI エージェント用の Python ブリッジ。

ホストとは標準入出力の JSON Lines だけで通信し、Codex 固有のイベント形式は
このモジュール内に閉じ込める。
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


def codex_command(message: dict[str, Any], thread_id: str | None) -> list[str]:
    codex = os.environ.get("DAIBASE_CODEX", "codex")
    workspace = message["workspace"]
    mcp_url = message["mcpUrl"]
    prompt = build_prompt(message)
    common = [
        "-c",
        'approval_policy="never"',
        "-c",
        f'mcp_servers.daibase.url="{mcp_url}"',
        "-c",
        'mcp_servers.daibase.default_tools_approval_mode="approve"',
    ]
    if thread_id:
        return [
            codex,
            "exec",
            "resume",
            "--json",
            "--skip-git-repo-check",
            *common,
            thread_id,
            prompt,
        ]
    return [
        codex,
        "exec",
        "--json",
        "--color",
        "never",
        "--sandbox",
        "read-only",
        "--skip-git-repo-check",
        "-C",
        workspace,
        *common,
        prompt,
    ]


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


def normalize_event(event: dict[str, Any]) -> Iterable[dict[str, Any]]:
    event_type = event.get("type")
    if event_type == "thread.started" and event.get("thread_id"):
        yield {"type": "thread", "threadId": event["thread_id"]}
        return

    item = event.get("item") or {}
    item_type = item.get("type")
    if event_type == "item.completed" and item_type == "agent_message":
        yield {"type": "assistant", "text": item.get("text", "")}
    elif event_type in {"item.started", "item.completed"} and item_type:
        label = item.get("name") or item.get("command") or item_type.replace("_", " ")
        yield {
            "type": "activity",
            "activityId": item.get("id") or f"{item_type}:{label}",
            "status": "started" if event_type == "item.started" else "completed",
            "label": str(label),
        }
    elif event_type == "turn.failed":
        error = event.get("error") or {}
        yield {"type": "error", "message": error.get("message", "Codex turn failed")}
    elif event_type == "turn.completed":
        yield {"type": "complete"}


def run_turn(message: dict[str, Any], thread_id: str | None) -> str | None:
    emit({"type": "status", "status": "running"})
    process = subprocess.Popen(
        codex_command(message, thread_id),
        cwd=message["workspace"],
        stdin=subprocess.DEVNULL,
        stdout=subprocess.PIPE,
        stderr=subprocess.PIPE,
        text=True,
        env=os.environ.copy(),
    )
    assert process.stdout is not None
    stderr_lines: list[str] = []
    stderr_thread = threading.Thread(
        target=drain_stderr,
        args=(process.stderr, stderr_lines),
        daemon=True,
    )
    stderr_thread.start()
    next_thread_id = thread_id
    for line in process.stdout:
        try:
            event = json.loads(line)
        except json.JSONDecodeError:
            continue
        for payload in normalize_event(event):
            if payload["type"] == "thread":
                next_thread_id = payload["threadId"]
            emit(payload)

    return_code = process.wait()
    stderr_thread.join(timeout=1)
    stderr = "\n".join(stderr_lines).strip()
    if return_code != 0:
        emit({"type": "error", "message": stderr or f"Codex exited with code {return_code}"})
    emit({"type": "status", "status": "idle"})
    return next_thread_id


def drain_stderr(stream: Any, lines: list[str]) -> None:
    if stream is None:
        return
    for line in stream:
        lines.append(line.rstrip("\n"))


def main() -> None:
    emit({"type": "ready"})
    thread_id: str | None = None
    for line in sys.stdin:
        try:
            message = json.loads(line)
            if message.get("type") != "prompt":
                continue
            thread_id = run_turn(message, thread_id)
        except Exception as error:  # 1 ターンの失敗後も次の依頼を受け付ける。
            emit({"type": "error", "message": str(error)})
            emit({"type": "status", "status": "idle"})


if __name__ == "__main__":
    main()
