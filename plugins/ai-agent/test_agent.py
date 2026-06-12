import io
import subprocess
import unittest
from unittest.mock import Mock, patch

from agent import build_prompt, codex_command, normalize_event, run_turn


class AgentBridgeTest(unittest.TestCase):
    def setUp(self):
        self.message = {
            "workspace": "/tmp/notes",
            "mcpUrl": "http://127.0.0.1:17620/mcp",
            "prompt": "Main を更新して",
            "context": {"namespaceName": "Work", "location": "Work:Main.md"},
        }

    def test_new_turn_uses_read_only_codex_and_daibase_mcp(self):
        command = codex_command(self.message, None)

        self.assertEqual(command[:3], ["codex", "exec", "--json"])
        self.assertIn("read-only", command)
        self.assertIn('mcp_servers.daibase.url="http://127.0.0.1:17620/mcp"', command)
        self.assertIn('mcp_servers.daibase.default_tools_approval_mode="approve"', command)
        self.assertIn("Main を更新して", command[-1])

    def test_resume_uses_existing_thread(self):
        command = codex_command(self.message, "thread-1")

        self.assertEqual(command[:4], ["codex", "exec", "resume", "--json"])
        self.assertIn("--skip-git-repo-check", command)
        self.assertIn('mcp_servers.daibase.default_tools_approval_mode="approve"', command)
        self.assertIn("thread-1", command)

    def test_normalizes_agent_message(self):
        events = list(
            normalize_event(
                {"type": "item.completed", "item": {"type": "agent_message", "text": "完了"}}
            )
        )

        self.assertEqual(events, [{"type": "assistant", "text": "完了"}])

    def test_normalizes_activity_with_stable_item_id(self):
        started = list(
            normalize_event(
                {
                    "type": "item.started",
                    "item": {"id": "call-1", "type": "mcp_tool_call"},
                }
            )
        )
        completed = list(
            normalize_event(
                {
                    "type": "item.completed",
                    "item": {"id": "call-1", "type": "mcp_tool_call"},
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

    @patch("agent.subprocess.Popen")
    @patch("agent.emit")
    def test_turn_always_returns_to_idle_when_codex_fails(self, emit, popen):
        process = Mock()
        process.stdout = io.StringIO("")
        process.stderr = io.StringIO("authentication required")
        process.wait.return_value = 1
        popen.return_value = process

        run_turn(self.message, None)

        self.assertEqual(popen.call_args.kwargs["stdin"], subprocess.DEVNULL)
        emit.assert_any_call({"type": "error", "message": "authentication required"})
        self.assertEqual(emit.call_args.args[0], {"type": "status", "status": "idle"})


if __name__ == "__main__":
    unittest.main()
