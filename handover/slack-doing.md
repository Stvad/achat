# How Slack does everyday messaging (for comparing with achat)

Researched 2026-12-26 from web pages; nothing was tried in Slack itself. **[M]** = from memory, not checked. H/ = https://slack.com/help/articles/. Counts are my tally of the described steps.

## Writing and formatting
- **Toolbar (computer):** hidden by default as of the December 2026 simplification; a formatting icon shows it, and selecting text brings up the options. Bold, italic, underline, strike, inline code, quote, code block, numbered and bulleted lists. (H/202288908-Format-your-messages)
- **Typing shortcuts:** "1. " or "* " plus space starts a list. Enter sends, Shift+Enter breaks the line; a preference swaps this. Markdown-like marks (*bold*, _italic_, ~strike~, backticks) also work. (same; H/360039953113)
- **Link onto a selection:** select words, paste a URL, and the words become the link (one keystroke) (https://zapier.com/blog/hyperlink-in-slack). Cmd/Ctrl+Shift+U opens link entry. (H/201374536-Slack-keyboard-shortcuts)
- **Up arrow:** by default it moves focus to the last message; a preference makes it edit your last message. Cmd/Ctrl+Up always edits. (H/201374536; https://tidbits.com/2022/04/11/tipbits-edit-slack-messages-more-easily-on-the-mac/)
- **Mentions:** typing @ opens a name picker **[M]**. @channel/@here were dropped inside DMs, where every message notifies anyway. (https://slack.com/release-notes/android)
- **Emoji:** ":" plus part of a name searches; or the smiley button (2 clicks). On iPhone you use the keyboard's emoji, or type the code for custom ones. (H/202931348-Use-emoji-and-reactions)
- **Drafts:** kept automatically when you leave a conversation; one "Drafts & sent" list (top of computer sidebar, phone Home) with Drafts, Scheduled, Sent. Hold a draft on phone to send, schedule, edit, delete. (H/201457107) A pencil marks conversations with a draft, and drafts follow you between devices **[M]**.

## Reacting
- **Computer:** hover shows a few one-click emoji (1 click, customisable); any other: add-reaction icon, pick (2 clicks).
- **Phone:** hold the message, tap an emoji in the frequently-used row (hold + 1 tap), or open the full picker.
- Tap an existing reaction to add yours; tap your highlighted one to remove it.
- **Who reacted:** hover on computer, hold the reaction on phone. (H/202931348)

## Editing and deleting
- Computer: hover, "more" menu, Edit or Delete (with confirmation; permanent). Phone: hold, choose, confirm with a tick; Android also double-tap to edit. Edited messages are labelled. (H/202395258-Edit-or-delete-messages)
- **Undo send, computer only:** Cmd/Ctrl+Z within 15 seconds, with an empty box and without leaving the conversation. The message and files return to the box. No phone equivalent.

## Files and pictures
- Computer: drag in or use +, up to 10 at once, reorder previews, add text and image descriptions; 1 GB per file. Pasting a screenshot attaches it **[M]**.
- Phone: +, pick from recent photos or library, optionally mark up the image, send. (H/201330736-Add-files-to-Slack)
- Several images in a message can be swiped through full screen on phone. (https://slack.com/release-notes/ios, 2020)
- **Link previews:** appear automatically; hover and press x to remove one (option to block that site). None if the same link was shared there within an hour, or with more than five links. Phone removal is described inconsistently. (H/204399343)
- **File browser:** a Files view across all conversations plus a per-conversation tab, both searchable. (H/201330736)

## Searching
- One search field (Cmd/Ctrl+G); Cmd/Ctrl+F searches the current conversation.
- Modifiers: in:, from:, has:, is:saved, is:thread, before:/after:/on:/during:, quotes, minus to exclude. Filter controls do the same without syntax, on phone too.
- Results split into Messages, Files, People, Channels. Recent searches appear when you open search (phone) or behind a clock icon (computer). (H/202528808-Search-in-Slack)
- Clicking a result opens the conversation at that message, highlighted, with surrounding history **[M]**.

## Sending later
- Computer: schedule control beside Send, pick a preset or custom time. Phone: **hold Send**.
- Waiting messages sit in Drafts & sent > Scheduled: edit, reschedule, send now, cancel, delete (hold on phone). (H/1500012915082)

## Keeping for later
- **Changed in October 2026:** "Later" became a **To-dos** tab; items with reminders became to-dos, the rest moved to **Saved** under Home. (H/55757634348435-Later-is-now-To-dos)
- **Save:** A on a focused message (H/201374536).
- **Remind me:** hover > more > remind (computer) or hold > remind (phone), then preset or custom; "tomorrow" means 9 a.m. A notification and badge arrive. (H/208423427-Set-a-reminder)
- **Pins (shared):** hover > more > Pin; they collect in a Pins tab at the top of the conversation. Links and files can go into folders there; "bookmarks" no longer appear in that article. (H/205239997-Pin-messages-and-bookmark-links)
- **Mark unread:** hold > Mark unread (phone); Alt/Option-click (computer). (H/201457107; H/201374536)

## Phone gestures
- **Long press is the main one:** message menu (react, reply in thread, edit, mark unread, remind, share, copy link). (https://slack.com/blog/productivity/get-more-from-slack-on-mobile, 2019, so the list is dated)
- Hold a conversation on Home for quick actions (mark read, mute, leave) (2021); a 2023 note says holding its name previews it without marking it read. (https://slack.com/release-notes/ios)
- **Swipes:** right/left move between a conversation and where you came from (https://slack.com/blog/productivity/simpler-more-organized-slack-mobile-app, 2020; every swipe also has a button). Pulling down from the header shows recent conversations (https://slack.design/articles/re-designing-slack-on-mobile/).
- **Catch Up:** unread conversations as cards; swipe right = read, left = keep unread. (H/226410907)
- **Swipe to reply:** I found no sign Slack has it; tap a message to open its thread **[M]**.
- **Haptics:** only a passing mention that Recap uses them on phone (https://slack.design/articles/prioritizing-craft-in-recap-our-newest-ai-powered-feature/). Ticks on long press and reaction are **[M]**.

## Notifications per conversation
- Channels and group DMs: **All new posts** or **Just mentions**. Computer: bell at the top. Phone: tap name > settings > Notifications. Extras: banners, a different phone setting, badge for every unread, all thread replies. (H/360056534254)
- **Mute:** phone: tap name, toggle (about 3 taps); or hold in the list. Temporary mute for an hour or until tomorrow. Muted conversations grey out and can be hidden. (H/204411433)
- One list of all exceptions in Preferences, each resettable.

## Where other messengers do better for one-to-one and small groups
- **Swipe right on a message to reply** (WhatsApp https://faq.whatsapp.com/3369496729786910/ ; Signal https://support.signal.org/hc/en-us/articles/6851465208986 ; iMessage https://support.apple.com/guide/iphone/iph82fb73ba3/ios). Why: quoting one line in a casual chat is frequent; Slack makes you open a thread, which hides the answer from the main flow.
- **Double-tap to react** (Telegram: default emoji, changeable https://telegram.org/blog/reactions-spoilers-translations ; iMessage opens Tapbacks https://support.apple.com/guide/iphone/iph018d3c336/ios). Why: faster than a long press. Telegram users report accidental triggers.
- **Delete for everyone / unsend on the phone:** WhatsApp within a limited window (https://faq.whatsapp.com/536716627060755/ ; the search summary said about an hour, I remember about two days **[M]**), Signal 24 h (https://support.signal.org/hc/en-us/articles/360050426432), Telegram either side's messages in one-to-one (https://telegram.org/faq), iMessage undo send 2 min. Why: mistakes happen mostly on phones.
- **Visible edit history** (iMessage: edit within 15 min, tap "Edited" https://support.apple.com/guide/iphone/iphe67195653/ios). Why: trust between friends.
- **Scheduling extras** (Telegram): send without sound, send when the other person is online, repeat; scheduling to yourself is a reminder. (https://telegram.org/blog/scheduled-reminders-themes ; "when online" seen only in translation strings) Why: considerate across time zones.
- **Shared media per chat** (Telegram: tabs for media, files, voice, links; date jump, calendar https://telegram.org/blog/shared-media-scrolling-calendar-join-requests-and-more). Why: "that photo from May" is found by browsing, not by search words.
- **Swipe actions on the chat list** (WhatsApp archive; Telegram swipe to archive, hold to pin). Why: tidying without opening.
- **View-once media** (Signal, WhatsApp): for sensitive pictures (https://support.signal.org/hc/en-us/articles/360038443071).

## Leave out
Workspaces, channel management, workflows, canvases, folders/extra tabs, admin preview blocking. To-dos is a work tool; a simple Saved list plus "remind me" covers friends.
