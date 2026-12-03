"""Exercise the installed APK through accessibility and system input, including release builds."""
import argparse
import os
import re
import subprocess
import time
import xml.etree.ElementTree as ET

PACKAGE = "com.lectureboard.workspace"
ACTIVITY = PACKAGE + "/.MainActivity"
DUMP_PATH = "/data/local/tmp/atlas-smoke.xml"
# Numeric fixtures are unaffected by the emulator keyboard's capitalization.
TITLE = "879401623"
BODY = "5632849170"
# Older Android WebViews expose the value of an input without its accessible name.
EDITABLE_VALUES = {"Document title": "Untitled note", "Note body": "", "Search Library": ""}

def adb(*args, stderr=None):
    return subprocess.check_output(
        ["adb", "-s", os.environ["ANDROID_SERIAL"], *args],
        text=True, errors="replace", timeout=25, stderr=stderr,
    )

def find(label, editable=False):
    deadline = time.monotonic() + 45
    root = None
    while time.monotonic() < deadline:
        try:
            # The helper can return success with a diagnostic on stderr and no XML.
            dump = adb("shell", f"rm -f {DUMP_PATH} && uiautomator dump {DUMP_PATH}",
                       stderr=subprocess.STDOUT)
            if "null root node" in dump:
                time.sleep(.2)
                continue
        except subprocess.CalledProcessError as error:
            if error.returncode != 137:
                raise
            # Android can reclaim the dump helper during an activity restart.
            time.sleep(.2)
            continue
        root = ET.fromstring(adb("shell", "cat", DUMP_PATH))
        value_matches = []
        for node in root.iter("node"):
            attributes = node.attrib
            if attributes.get("package") != PACKAGE or attributes.get("enabled") != "true":
                continue
            if editable != (attributes.get("class") == "android.widget.EditText"):
                continue
            x, y, right, bottom = map(int, re.findall(r"-?\d+", attributes["bounds"]))
            if right <= x or bottom <= y:
                continue
            point = str((x + right) // 2), str((y + bottom) // 2)
            labels = [attributes.get(key, "") for key in ("content-desc", "text", "hint")]
            if any(text == label or text.startswith(label + " ") for text in labels):
                return point
            if editable and label in EDITABLE_VALUES and attributes.get("text", "") == EDITABLE_VALUES[label]:
                value_matches.append(point)
        if len(value_matches) == 1:
            return value_matches[0]
        time.sleep(.2)
    details = ET.tostring(root,encoding="unicode")[-16000:] if root is not None else "No accessibility dump completed."
    raise RuntimeError("Visible control not found: " + label + "\n" + details)

def tap(label, editable=False):
    adb("shell","input","tap",*find(label,editable))

def launch():
    adb("shell","am","force-stop",PACKAGE)
    adb("shell","am","start","-W","-n",ACTIVITY)

def main():
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("mode",choices=["seed","verify","both"])
    args = parser.parse_args()
    if not os.environ.get("ANDROID_SERIAL","").startswith("emulator-"):
        raise RuntimeError("Select an isolated Android emulator for this smoke test")
    launch()
    if args.mode != "verify":
        tap("New")
        tap("New note")
        tap("Document title", True)
        adb("shell","input","keycombination","113","29")
        adb("shell","input","text",TITLE)
        adb("shell","input","keyevent","111")
        tap("Note body", True)
        adb("shell","input","text",BODY)
        adb("shell","input","keyevent","111")
        tap("Back")
        find(TITLE)
    if args.mode != "seed":
        launch()
        # A populated Library can put the matching tile below the visible scroll area.
        tap("Search Library", True)
        adb("shell","input","text",TITLE)
        adb("shell","input","keyevent","111")
        tap(TITLE)
        find(BODY,True)
    print("Installed Android package smoke passed (" + args.mode + ")")

if __name__ == "__main__":
    main()
