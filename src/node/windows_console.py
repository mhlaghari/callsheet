"""Type into, or read, the console window of one running agent (Windows only).

One JSON request on stdin: {"pid", "startedAt", "mode", "text" or "key"}.
mode is "send" (paste the text and press Enter), "press" or "screen".
Errors: one word on stderr and exit code 1.
"""

import json
import struct
import sys
import time

AGENTS = ("claude.exe", "node.exe", "bun.exe")
# name -> (virtual key, scan code, character)
KEYS = {
    "enter": (0x0D, 0x1C, "\r"), "esc": (0x1B, 0x01, "\x1b"), "tab": (0x09, 0x0F, "\t"),
    "space": (0x20, 0x39, " "), "up": (0x26, 0x48, "\0"), "down": (0x28, 0x50, "\0"),
}


class Refused(Exception):
    pass


def key_event(char="\0", vk=0, scan=0):
    """INPUT_RECORDs for a key going down and up."""
    record = b""
    for down in (1, 0):
        record += struct.pack("<HxxiHHHHI", 1, down, 1, vk, scan, ord(char), 0)
    return record


def text_events(text):
    units = text.encode("utf-16-le")
    return b"".join(key_event(chr(u)) for (u,) in struct.iter_unpack("<H", units))


def paste_events(text):
    """A bracketed paste, so line breaks do not submit the message early."""
    body = text.replace("\r\n", "\n").replace("\n", "\r")
    return text_events("\x1b[200~" + body + "\x1b[201~")


def named_key(name):
    if name in KEYS:
        vk, scan, char = KEYS[name]
        return key_event(char, vk, scan)
    if len(name) == 1 and name in "123456789yn":
        return key_event(name, ord(name.upper()))
    raise Refused("bad_key")


class Console:
    def __init__(self, pid):
        import ctypes
        from ctypes import wintypes as w

        self.c, self.w = ctypes, w
        k = self.k = ctypes.WinDLL("kernel32", use_last_error=True)
        k.CreateFileW.restype = w.HANDLE
        k.CreateFileW.argtypes = [w.LPCWSTR, w.DWORD, w.DWORD, w.LPVOID, w.DWORD, w.DWORD, w.HANDLE]
        k.OpenProcess.restype = w.HANDLE
        k.OpenProcess.argtypes = [w.DWORD, w.BOOL, w.DWORD]
        k.QueryFullProcessImageNameW.argtypes = [w.HANDLE, w.DWORD, w.LPWSTR, w.LPVOID]
        k.GetProcessTimes.argtypes = [w.HANDLE] + [w.LPVOID] * 4
        k.WriteConsoleInputW.argtypes = [w.HANDLE, w.LPVOID, w.DWORD, w.LPVOID]
        k.GetConsoleScreenBufferInfo.argtypes = [w.HANDLE, w.LPVOID]
        k.ReadConsoleOutputCharacterW.argtypes = [w.HANDLE, w.LPWSTR, w.DWORD, w.DWORD, w.LPVOID]
        self.pid = pid

    def check(self, started_at):
        """The process must still be the agent, not a later one with the same number."""
        c, w, k = self.c, self.w, self.k
        process = k.OpenProcess(0x1000, False, self.pid)  # PROCESS_QUERY_LIMITED_INFORMATION
        if not process:
            raise Refused("agent_left")
        name, size = c.create_unicode_buffer(1024), w.DWORD(1024)
        times = [w.FILETIME() for _ in range(4)]
        ok = k.QueryFullProcessImageNameW(process, 0, name, c.byref(size)) and k.GetProcessTimes(
            process, *[c.byref(t) for t in times])
        created = ((times[0].dwHighDateTime << 32) + times[0].dwLowDateTime) / 10000 - 11644473600000
        ended = times[1].dwHighDateTime or times[1].dwLowDateTime
        k.CloseHandle(w.HANDLE(process))
        if not ok or ended or name.value.lower().split("\\")[-1] not in AGENTS or created > started_at + 5000:
            raise Refused("agent_left")

    def open(self, name):
        self.k.FreeConsole()
        if not self.k.AttachConsole(self.w.DWORD(self.pid)):
            raise Refused(f"attach_failed_{self.c.get_last_error()}")
        handle = self.k.CreateFileW(name, 0xC0000000, 3, None, 3, 0, None)
        if handle in (None, self.c.c_void_p(-1).value):
            raise Refused(f"open_failed_{self.c.get_last_error()}")
        return handle

    def write(self, *batches):
        handle, done = self.open("CONIN$"), self.w.DWORD()
        for i, events in enumerate(batches):
            if i:
                time.sleep(0.4)  # let the agent take the paste before Enter
            for at in range(0, len(events), 20 * 256):
                part = events[at:at + 20 * 256]
                while part:
                    if not self.k.WriteConsoleInputW(handle, part, len(part) // 20, self.c.byref(done)) or not done.value:
                        raise Refused(f"write_failed_{self.c.get_last_error()}")
                    part = part[done.value * 20:]

    def screen(self):
        handle, info, read = self.open("CONOUT$"), self.c.create_string_buffer(22), self.w.DWORD()
        if not self.k.GetConsoleScreenBufferInfo(handle, info):
            raise Refused(f"read_failed_{self.c.get_last_error()}")
        width, _, _, _, _, _, top, _, bottom, _, _ = struct.unpack("<hhhhHhhhhhh", info.raw)
        lines = []
        for y in range(top, bottom + 1):
            line = self.c.create_unicode_buffer(width + 1)
            self.k.ReadConsoleOutputCharacterW(handle, line, width, (y & 0xFFFF) << 16, self.c.byref(read))
            lines.append(line.value.rstrip())
        return "\n".join(lines).rstrip()


def main():
    request = json.loads(sys.stdin.buffer.read())
    console = Console(int(request["pid"]))
    console.check(float(request["startedAt"]))
    if request["mode"] == "send":
        console.write(paste_events(request["text"]), named_key("enter"))
    elif request["mode"] == "press":
        console.write(named_key(request["key"]))
    else:
        sys.stdout.buffer.write(console.screen().encode("utf-8", "replace"))


if __name__ == "__main__":
    try:
        main()
    except Refused as refused:
        sys.exit(str(refused))
