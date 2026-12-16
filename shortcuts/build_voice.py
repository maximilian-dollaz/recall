"""Build one person's "Recall Voice" shortcut: tap, talk as long as you like, tap Done, and it's in Recall.
Recording starts the moment it runs (put it on the Action Button, Control Center or the Lock Screen).
The recording goes to Recall, which writes out every word (Deepgram) and files the note into a project.
The audio is kept with the note, so it can be heard again.
The app runs this per person with their own save address (it carries their phone key), then signs it:
python3 build_voice.py <save-url> <out.unsigned.shortcut>"""
import plistlib, uuid, os, sys

URL = sys.argv[1] if len(sys.argv) > 1 else os.environ.get("RECALL_PUBLIC_URL", "http://localhost:3344").rstrip("/") + "/api/save"
OUT = sys.argv[2] if len(sys.argv) > 2 else os.path.join(os.path.dirname(os.path.abspath(__file__)), "voice-note.unsigned.shortcut")
U = lambda: str(uuid.uuid4()).upper()
REC, DEV, POST = U(), U(), U()

def out(name, uid): return {"OutputName": name, "OutputUUID": uid, "Type": "ActionOutput"}
def text(s): return {"Value": {"string": s}, "WFSerializationType": "WFTextTokenString"}
def token(name, uid): return {"Value": {"attachmentsByRange": {"{0, 1}": out(name, uid)}, "string": "￼"}, "WFSerializationType": "WFTextTokenString"}
def act(ident, **p): return {"WFWorkflowActionIdentifier": f"is.workflow.actions.{ident}", "WFWorkflowActionParameters": p}

actions = [
    # "Normal" is AAC (.m4a), about half a megabyte a minute: an hour is ~30 MB, fine on cellular.
    act("recordaudio", UUID=REC, WFRecordingStart="Immediately", WFRecordingEnd="On Tap", WFRecordingCompression="Normal"),
    act("getdevicedetails", UUID=DEV),
    act("downloadurl", UUID=POST, WFURL=URL, WFHTTPMethod="POST", WFHTTPBodyType="Form", WFFormValues={
        "Value": {"WFDictionaryFieldValueItems": [
            {"WFItemType": 5, "WFKey": text("files"), "WFValue": {"Value": {"Value": out("Recorded Audio", REC), "WFSerializationType": "WFTextTokenAttachment"}, "WFSerializationType": "WFTokenAttachmentParameterState"}},
            {"WFItemType": 0, "WFKey": text("who"), "WFValue": token("Device Name", DEV)},
            {"WFItemType": 0, "WFKey": text("source"), "WFValue": text("voice-shortcut")},
        ]},
        "WFSerializationType": "WFDictionaryFieldValue"}),
    act("notification", UUID=U(), WFNotificationActionBody=text("Voice note in Recall. The words will be there in a minute.")),
]

shortcut = {
    "WFQuickActionSurfaces": [], "WFWorkflowActions": actions, "WFWorkflowClientVersion": "4711",
    "WFWorkflowHasOutputFallback": False, "WFWorkflowHasShortcutInputVariables": False,
    "WFWorkflowIcon": {"WFWorkflowIconGlyphNumber": 61440, "WFWorkflowIconStartColor": 4282601983},
    "WFWorkflowImportQuestions": [], "WFWorkflowInputContentItemClasses": [],
    "WFWorkflowMinimumClientVersion": 900, "WFWorkflowMinimumClientVersionString": "900",
    "WFWorkflowOutputContentItemClasses": [], "WFWorkflowTypes": ["WFWorkflowTypeShowInSearch"],
}
with open(OUT, "wb") as f: plistlib.dump(shortcut, f, fmt=plistlib.FMT_BINARY)
print("ok")
