import struct
import subprocess
import sys
import unittest
from pathlib import Path

NODE = Path(__file__).resolve().parents[1] / "src" / "node"
sys.path.insert(0, str(NODE))
import windows_console as wc  # noqa: E402


def typed(events):
    """The characters of the key-down records."""
    rows = list(struct.iter_unpack("<HxxiHHHHI", events))
    assert all(r[0] == 1 and r[2] == 1 for r in rows)
    assert [r[1] for r in rows] == [1, 0] * (len(rows) // 2)
    return b"".join(struct.pack("<H", r[5]) for r in rows if r[1]).decode("utf-16-le")


class WindowsConsole(unittest.TestCase):
    def test_a_message_is_one_paste_and_keeps_its_line_breaks(self):
        self.assertEqual(typed(wc.paste_events("a\nb\r\nc")), "\x1b[200~a\rb\rc\x1b[201~")

    def test_emoji_and_arabic_survive(self):
        self.assertEqual(typed(wc.text_events("مرحبا 👋")), "مرحبا 👋")

    def test_keys(self):
        self.assertEqual(typed(wc.named_key("enter")), "\r")
        self.assertEqual(typed(wc.named_key("2")), "2")
        self.assertEqual(struct.unpack_from("<HxxiHHHHI", wc.named_key("up"))[3], 0x26)
        for bad in ("q", "0", "ctrl+c", ""):
            with self.assertRaises(wc.Refused):
                wc.named_key(bad)

    @unittest.skipUnless(sys.platform == "win32", "needs a Windows process")
    def test_a_process_that_is_not_an_agent_is_refused(self):
        child = subprocess.Popen(["cmd.exe", "/c", "pause"], stdin=subprocess.PIPE, stdout=subprocess.DEVNULL)
        try:
            with self.assertRaises(wc.Refused):
                wc.Console(child.pid).check(9e15)
        finally:
            child.kill()
            child.wait()


if __name__ == "__main__":
    unittest.main()
