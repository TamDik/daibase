import unittest

from agent import app_server_command, build_prompt, normalize_notification, thread_start_params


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

    def test_thread_uses_read_only_codex_and_daibase_mcp(self):
        params = thread_start_params(self.message)

        self.assertEqual(params["cwd"], "/tmp/notes")
        self.assertEqual(params["sandbox"], "read-only")
        self.assertEqual(params["approvalPolicy"], "never")
        self.assertEqual(
            params["config"]["mcp_servers"]["daibase"],
            {
                "url": "http://127.0.0.1:17620/mcp",
                "default_tools_approval_mode": "approve",
            },
        )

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

    def test_prompt_requires_mcp_for_content_changes(self):
        prompt = build_prompt(self.message)

        self.assertIn("必ず daibase MCP server", prompt)
        self.assertIn("Work:Main.md", prompt)

if __name__ == "__main__":
    unittest.main()
