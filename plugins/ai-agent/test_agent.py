import unittest
from unittest.mock import Mock, call, patch

from agent import (
    CodexAppServer,
    account_payload,
    app_server_command,
    build_prompt,
    emit_account,
    emit_runtime_status,
    login_started_payload,
    normalize_notification,
    rate_limits_payload,
    session_payload,
    thread_start_params,
)


class AgentBridgeTest(unittest.TestCase):
    def setUp(self):
        self.message = {
            "workspace": "/tmp/notes",
            "mcpUrl": "http://127.0.0.1:17620/mcp",
            "prompt": "Main を更新して",
            "context": {"namespaceName": "Work", "location": "Work:Main.md"},
        }

    def test_uses_codex_app_server(self):
        command = app_server_command()

        self.assertEqual(command, ["codex", "app-server"])

    def test_exposes_chatgpt_account_without_tokens(self):
        payload = account_payload(
            {
                "requiresOpenaiAuth": True,
                "account": {"type": "chatgpt", "email": "user@example.com", "planType": "plus"},
            }
        )

        self.assertEqual(
            payload,
            {
                "type": "account",
                "authType": "chatgpt",
                "email": "user@example.com",
                "plan": "plus",
            },
        )

    def test_exposes_missing_login(self):
        payload = account_payload({"requiresOpenaiAuth": True, "account": None})

        self.assertEqual(payload, {"type": "account", "authType": "not_logged_in"})

    @patch("agent.emit")
    def test_account_lookup_failure_does_not_stop_runtime(self, emit):
        server = Mock()
        server.read_account.side_effect = RuntimeError("unsupported")

        emit_account(server)

        self.assertEqual(
            emit.call_args_list,
            [
                call({"type": "account", "authType": "unknown"}),
                call({"type": "error", "message": "Codex account could not be read: unsupported"}),
            ],
        )

    def test_exposes_chatgpt_login_url_without_tokens(self):
        payload = login_started_payload(
            {"type": "chatgpt", "loginId": "login-1", "authUrl": "https://auth.openai.com/"}
        )

        self.assertEqual(
            payload,
            {
                "type": "account_login_started",
                "loginId": "login-1",
                "authUrl": "https://auth.openai.com/",
            },
        )

    @patch("agent.emit_account")
    @patch("agent.emit")
    def test_switch_account_logs_out_and_waits_for_chatgpt_login(self, emit, emit_account):
        server = Mock()
        server.request.side_effect = [
            {},
            {"type": "chatgpt", "loginId": "login-1", "authUrl": "https://auth.openai.com/"},
        ]

        CodexAppServer.switch_account(server)

        self.assertEqual(
            server.request.call_args_list,
            [
                call("account/logout", None),
                call(
                    "account/login/start",
                    {"type": "chatgpt", "codexStreamlinedLogin": True},
                ),
            ],
        )
        server.wait_for_login.assert_called_once_with("login-1")
        emit.assert_any_call({"type": "account", "authType": "not_logged_in"})
        emit_account.assert_called_once_with(server)

    def test_thread_uses_read_only_codex_and_daibase_mcp(self):
        params = thread_start_params(self.message)

        self.assertEqual(params["cwd"], "/tmp/notes")
        self.assertEqual(params["sandbox"], "read-only")
        self.assertEqual(params["approvalPolicy"], "never")
        self.assertEqual(params["config"]["model_reasoning_summary"], "auto")
        self.assertEqual(
            params["config"]["mcp_servers"]["daibase"],
            {
                "url": "http://127.0.0.1:17620/mcp",
                "default_tools_approval_mode": "approve",
            },
        )

    def test_exposes_thread_session_status(self):
        payload = session_payload(
            {
                "thread": {"id": "thread-1"},
                "model": "gpt-5.4",
                "modelProvider": "openai",
                "serviceTier": "fast",
                "cwd": "/tmp/notes",
                "instructionSources": ["/tmp/notes/AGENTS.md"],
                "approvalPolicy": "never",
                "sandbox": {"type": "readOnly", "networkAccess": False},
                "reasoningEffort": "high",
            }
        )

        self.assertEqual(payload["type"], "session")
        self.assertEqual(payload["threadId"], "thread-1")
        self.assertEqual(payload["sandbox"], "read-only")
        self.assertEqual(payload["approvalPolicy"], "never")
        self.assertEqual(payload["reasoningEffort"], "high")

    @patch("agent.emit")
    def test_exposes_default_model_before_thread_start(self, emit):
        server = Mock()
        server.read_default_model.return_value = {
            "type": "session",
            "model": "gpt-5.4",
            "modelProvider": "openai",
            "reasoningEffort": "medium",
            "serviceTier": "default",
            "cwd": "/tmp/notes",
            "sandbox": "read-only",
            "approvalPolicy": "never",
            "instructionSources": [],
        }

        emit_runtime_status(server, "/tmp/notes")

        emit.assert_called_once_with(server.read_default_model.return_value)

    def test_normalizes_thread_token_usage_and_status(self):
        usage = list(
            normalize_notification(
                {
                    "method": "thread/tokenUsage/updated",
                    "params": {
                        "tokenUsage": {
                            "total": {
                                "totalTokens": 120,
                                "inputTokens": 80,
                                "cachedInputTokens": 20,
                                "outputTokens": 40,
                                "reasoningOutputTokens": 10,
                            },
                            "last": {"totalTokens": 30},
                            "modelContextWindow": 1000,
                        }
                    },
                }
            )
        )
        status = list(
            normalize_notification(
                {"method": "thread/status/changed", "params": {"status": {"type": "active"}}}
            )
        )

        self.assertEqual(usage[0]["type"], "token_usage")
        self.assertEqual(usage[0]["totalTokens"], 120)
        self.assertEqual(usage[0]["lastTokens"], 30)
        self.assertEqual(status, [{"type": "thread_status", "status": "active"}])

    def test_exposes_rate_limit_windows_without_account_secrets(self):
        payload = rate_limits_payload(
            {
                "rateLimits": {
                    "primary": {"usedPercent": 20, "windowDurationMins": 300, "resetsAt": 123},
                    "secondary": {
                        "usedPercent": 40,
                        "windowDurationMins": 10080,
                        "resetsAt": 456,
                    },
                    "credits": {"hasCredits": True, "unlimited": False, "balance": "7.25"},
                }
            }
        )

        self.assertEqual(payload["type"], "rate_limits")
        self.assertEqual(payload["primaryUsedPercent"], 20)
        self.assertEqual(payload["secondaryWindowMinutes"], 10080)
        self.assertEqual(payload["creditsBalance"], "7.25")

    def test_normalizes_agent_message_delta(self):
        events = list(
            normalize_notification(
                {
                    "method": "item/agentMessage/delta",
                    "params": {"itemId": "message-1", "delta": "更新"},
                }
            )
        )

        self.assertEqual(
            events,
            [{"type": "assistant_delta", "messageId": "message-1", "delta": "更新"}],
        )

    def test_normalizes_completed_agent_message(self):
        events = list(
            normalize_notification(
                {
                    "method": "item/completed",
                    "params": {
                        "item": {"id": "message-1", "type": "agentMessage", "text": "更新しました。"}
                    },
                }
            )
        )

        self.assertEqual(
            events,
            [
                {
                    "type": "assistant_complete",
                    "messageId": "message-1",
                    "text": "更新しました。",
                }
            ],
        )

    def test_does_not_expose_message_lifecycle_as_activity(self):
        events = list(
            normalize_notification(
                {
                    "method": "item/started",
                    "params": {"item": {"id": "message-1", "type": "agentMessage", "text": ""}},
                }
            )
        )

        self.assertEqual(events, [])

    def test_streams_reasoning_summary_without_exposing_raw_reasoning(self):
        started = list(
            normalize_notification(
                {
                    "method": "item/started",
                    "params": {"item": {"id": "reasoning-1", "type": "reasoning"}},
                }
            )
        )
        summary = list(
            normalize_notification(
                {
                    "method": "item/reasoning/summaryTextDelta",
                    "params": {"itemId": "reasoning-1", "summaryIndex": 0, "delta": "関連箇所を確認します。"},
                }
            )
        )
        raw = list(
            normalize_notification(
                {
                    "method": "item/reasoning/textDelta",
                    "params": {"itemId": "reasoning-1", "contentIndex": 0, "delta": "非公開の推論"},
                }
            )
        )

        self.assertEqual(started, [{"type": "reasoning_started", "reasoningId": "reasoning-1"}])
        self.assertEqual(
            summary,
            [
                {
                    "type": "reasoning_summary_delta",
                    "reasoningId": "reasoning-1",
                    "delta": "関連箇所を確認します。",
                }
            ],
        )
        self.assertEqual(raw, [])

    def test_completes_reasoning_with_final_summary(self):
        events = list(
            normalize_notification(
                {
                    "method": "item/completed",
                    "params": {
                        "item": {
                            "id": "reasoning-1",
                            "type": "reasoning",
                            "summary": ["関連箇所を確認しました。", "既存パターンに合わせます。"],
                            "content": ["非公開の推論"],
                        }
                    },
                }
            )
        )

        self.assertEqual(
            events,
            [
                {
                    "type": "reasoning_complete",
                    "reasoningId": "reasoning-1",
                    "text": "関連箇所を確認しました。\n\n既存パターンに合わせます。",
                }
            ],
        )

    def test_normalizes_activity_with_stable_item_id(self):
        started = list(
            normalize_notification(
                {
                    "method": "item/started",
                    "params": {
                        "item": {
                            "id": "call-1",
                            "type": "mcpToolCall",
                            "server": "daibase",
                            "tool": "list_pages",
                        }
                    },
                }
            )
        )
        completed = list(
            normalize_notification(
                {
                    "method": "item/completed",
                    "params": {
                        "item": {
                            "id": "call-1",
                            "type": "mcpToolCall",
                            "server": "daibase",
                            "tool": "list_pages",
                        }
                    },
                }
            )
        )

        self.assertEqual(started[0]["activityId"], "call-1")
        self.assertEqual(completed[0]["activityId"], "call-1")
        self.assertEqual(completed[0]["status"], "completed")
        self.assertEqual(started[0]["activityType"], "mcpToolCall")
        self.assertEqual(started[0]["title"], "list pagesを実行しています")
        self.assertEqual(
            started[0]["detail"],
            {"server": "daibase", "tool": "list_pages", "arguments": "null"},
        )
        self.assertEqual(completed[0]["title"], "list pagesを実行しました")

    def test_uses_mcp_progress_message_for_activity_detail(self):
        events = list(
            normalize_notification(
                {
                    "method": "item/mcpToolCall/progress",
                    "params": {"itemId": "call-1", "message": "ページ一覧を確認しています"},
                }
            )
        )

        self.assertEqual(
            events,
            [
                {
                    "type": "activity",
                    "activityId": "call-1",
                    "activityType": "mcpToolCall",
                    "status": "started",
                    "title": "ページ一覧を確認しています",
                }
            ],
        )

    def test_exposes_completed_mcp_details(self):
        events = list(
            normalize_notification(
                {
                    "method": "item/completed",
                    "params": {
                        "item": {
                            "id": "call-1",
                            "type": "mcpToolCall",
                            "server": "daibase",
                            "tool": "read_page",
                            "arguments": {"location": "Work:Main.md"},
                            "status": "completed",
                            "result": {"content": [{"type": "text", "text": "# Main"}]},
                            "durationMs": 42,
                        }
                    },
                }
            )
        )

        self.assertEqual(events[0]["title"], "read pageを実行しました")
        self.assertEqual(events[0]["detail"]["server"], "daibase")
        self.assertIn('"location": "Work:Main.md"', events[0]["detail"]["arguments"])
        self.assertIn('"text": "# Main"', events[0]["detail"]["result"])
        self.assertEqual(events[0]["detail"]["durationMs"], 42)

    def test_streams_command_output_to_activity(self):
        events = list(
            normalize_notification(
                {
                    "method": "item/commandExecution/outputDelta",
                    "params": {"itemId": "command-1", "delta": "PASS\n"},
                }
            )
        )

        self.assertEqual(
            events,
            [{"type": "activity_output_delta", "activityId": "command-1", "delta": "PASS\n"}],
        )

    def test_exposes_file_change_patch(self):
        events = list(
            normalize_notification(
                {
                    "method": "item/completed",
                    "params": {
                        "item": {
                            "id": "change-1",
                            "type": "fileChange",
                            "status": "completed",
                            "changes": [
                                {
                                    "path": "/tmp/Work/Main.md",
                                    "kind": {"type": "update", "unifiedDiff": "@@ -1 +1 @@"},
                                }
                            ],
                        }
                    },
                }
            )
        )

        self.assertEqual(events[0]["activityType"], "fileChange")
        self.assertEqual(events[0]["title"], "1件のファイルを変更しました")
        self.assertIn("Main.md", events[0]["detail"]["changes"])

    def test_prompt_requires_mcp_for_content_changes(self):
        prompt = build_prompt(self.message)

        self.assertIn("必ず daibase MCP server", prompt)
        self.assertIn("Work:Main.md", prompt)

if __name__ == "__main__":
    unittest.main()
