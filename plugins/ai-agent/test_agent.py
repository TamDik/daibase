import unittest

from agent import build_prompt, codex_command, normalize_event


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
        self.assertIn("Main を更新して", command[-1])

    def test_resume_uses_existing_thread(self):
        command = codex_command(self.message, "thread-1")

        self.assertEqual(command[:4], ["codex", "exec", "resume", "--json"])
        self.assertIn("thread-1", command)

    def test_normalizes_agent_message(self):
        events = list(
            normalize_event(
                {"type": "item.completed", "item": {"type": "agent_message", "text": "完了"}}
            )
        )

        self.assertEqual(events, [{"type": "assistant", "text": "完了"}])

    def test_prompt_requires_mcp_for_content_changes(self):
        prompt = build_prompt(self.message)

        self.assertIn("必ず daibase MCP server", prompt)
        self.assertIn("Work:Main.md", prompt)


if __name__ == "__main__":
    unittest.main()
