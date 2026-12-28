# After a meeting: your action items, from your own Grok

When a company meeting is filed in Recall, everyone on the team who was in it gets the meeting in their own library,
and Recall wakes each person's own Grok with **only that person's action items**. Grok then pings them.

Personal meetings, and meetings Recall isn't sure about (they wait in Clarify), never go out. Nobody is ever sent
someone else's task. A task whose owner isn't clear stays on the meeting page.

## What each person sets up (about 5 minutes, once)

Each person needs their own Grok Bot plan.

1. **Recall → Connectors → Grok Bot → Make my Grok key.** Leave the page open.
2. On a computer, open Grok Bot and make a new bot called **Recall**. Paste the instructions below into it.
3. In the bot, open **Connect apps**, add a **custom connector**, and paste the four lines Recall shows (Name, Server
   URL, Header name, Header value) with its Copy buttons. Save.
4. Say to the bot: *"Set up a routine with a webhook trigger."* Make sure the routine is Active.
5. Open the routine. Under **Webhook**, copy its URL and its key.
6. Back on Recall's Connectors page, open **Get your action items after each meeting**, paste the Routine URL and Routine
   key, and tap **Save and send a test**. The bot should ping "Recall says hello."

## The bot's instructions (paste as is)

```
You are my Recall follow-up. Recall wakes you after a meeting with a JSON body:
{"event": "new_meeting", "id", "title", "date", "recorded_by", "your_action_items": [{"what", "when"}], "next_step"}.

When it arrives:
1. Message me right away with the meeting title and my action items as a short checklist, each with its "when" if
   there is one. If your_action_items is empty, say there was nothing for me and give the group's next_step.
2. If I ask for more, read the meeting with the Recall connector: read_item with the id.
3. Offer once to help with the first item (a draft, research, a plan). Do it only if I say yes. Anything meant for
   someone else stays a draft for me to send.

Never send anything on my behalf unless I ask. Never comment on me or how I showed up in the meeting.
If the body has "test": true, just reply "Recall says hello."
```
