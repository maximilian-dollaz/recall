# The Grok team

Recall comes with three ready-made Grok bots. Each one has a single job, and they work together through the person's Recall.

| Bot | Its one job | Wakes up |
|---|---|---|
| [Insight](insight.md) | After each meeting: one insight the person hadn't seen, and one next step they didn't know AI could take | When a meeting is filed |
| [Doer](doer.md) | Does the step the person said yes to. Anything outgoing stays a draft. | When a teammate hands it a card |
| [Follow-through](follow-through.md) | Tracks what was promised in meetings, and offers to take small items off their plate | When a meeting is filed, and each weekday morning |

Every bot keeps [the team's rules](RULES.md). The two hard limits: never send anything on the person's behalf unless they asked, and never comment on the person or how they showed up.

## How they work together

```
meeting filed in Recall
   ├─► Insight: reads it plus related items → "💡 insight + next step. Reply yes."
   │      person: "yes" ─► hand_off → card on the team board ─► Recall wakes Doer
   │                                                        Doer: does it, saves to Recall, card → done
   └─► Follow-through: notes the promises → each morning: "due today… want Doer to draft it?"
```

Recall supplies three things:

- **The library**, through the Recall connector: search, read, save.
- **The team board**, through the tools `team_board`, `hand_off` and `update_card`. Bots hand each other work here, and the person can see it on the Connectors page.
- **The wake-ups.** Each bot's routine webhook. A filed meeting wakes Insight and Follow-through, and a card wakes whichever bot it's addressed to.

Grok Bot is required. Without it, Recall still captures and sorts everything, but no agents act on it.

## Building the templates (the owner, once)

Grok has no way for Recall to create bots, so the owner builds each one in their own Grok Bot and shares it. Do this for Insight, Doer and Follow-through:

1. In Grok Bot, make a new bot. Paste in its **Name**, **Description** and **Instructions** from its file, and add the [team's rules](RULES.md) at the end of the instructions.
2. Add its routines exactly as its file says (a webhook trigger, plus the Morning schedule for Follow-through).
3. Add the Recall connector with your own key (Recall → Connectors → Make my Grok key), and set the approval rules.
4. Test it. Paste the routine's webhook into Recall → Connectors → Your Grok team, then press **Save and send a test**.
5. Share it: **Bot details → Share → Create a copy → Publish → Copy link**.
6. Paste the link into Recall → Connectors → **Team links (only you see this)**.

Once the links are saved, everyone's Connectors page shows an **Add to Grok** button for each bot.

What a shared bot carries: its identity, description, skills and routines. What it doesn't carry: connectors, keys, chat history or memory ([Grok docs](https://docs.grok.com/grok-bot/bots)). That's why every person adds Recall and pastes the webhooks themselves.

## Setting it up (each person, about 10 minutes)

All of this is on Recall → Connectors:

1. **Make my Grok key.** Leave the page open.
2. Under **Your Grok team**, tap **Add Insight to Grok**, then **Add to Grok Bot**. Do the same for Doer and Follow-through.
3. In each bot, add the Recall connector using the key on screen.
4. For each bot, open **Wake … from Recall**, paste the routine's webhook URL and key, and tap **Save and send a test**.

Each person needs their own Grok Bot plan.

## Changing a bot

Edit its file here first, then make the same change in the owner's bot and publish again. People who already added the bot keep their own copy, so tell them to add it again if the change matters.
