# How Slack handles everyday reading (for comparison with achat)

Read 26 Dec 2026 from public pages, through a fetch tool that summarizes them; nothing was tried in an app. **[M]** = from memory, unverified. **[S]** = search summary or third party only. Help pages are `slack.com/help/articles/<number>`.

## 1. Finding a conversation
- **Desktop sidebar:** conversations listed by section; unread = bold name, mention = number (360025446073). Custom sections (paid) are private; drag a conversation in, or star it. Each sorts by name, recency or priority. By default, conversations idle for 30 days are hidden (360043207674, 212596808). Muted ones can be hidden.
- **Phone:** bottom tabs, with Home as the conversation list and unread ones at the top (slack.com/blog/simpler-more-organized-slack-mobile-app, 2020). Filing a chat into a section goes through its header, then Star or Move (360043207674).
- **Quick switcher:** Cmd/Ctrl+K, type a few letters, Return **[S]** (201374536). Matches fragments, initials and words in any order; ranks by how often and how recently you picked something. Before typing it listed only unread conversations (older post: slack.engineering/a-faster-smarter-quick-switcher/). Phone: a "Jump to" box on Home, 1 tap then type (slack.com/blog/productivity/get-more-from-slack-on-mobile, old).
- **Keyboard:** Option/Alt+Up/Down moves between conversations; add Shift for unread only (201374536).

## 2. Catching up
- **Desktop Unreads** (Cmd/Ctrl+Shift+A, or top of sidebar): all unread messages in one scroll, grouped by conversation. Each group has Mark as Read (Esc) and can be collapsed to postpone it; mark-all sits at the bottom; Undo. Sort by sidebar order, A-Z, recommended, newest or oldest. No new messages can be sent here; a timestamp jumps to the conversation (226410907).
- **Phone Catch up** (1 tap from Home): one conversation per card with a count of what is left. Swipe right = read, left = keep unread; Undo; long-press Mark as Read clears all (226410907).
- **Where a conversation opens** is a setting: where you left off (marks read), newest (marks read), or newest but leave unseen unread (360043037853).
- **New messages:** a line marks the first unread; a banner or pill jumps to it and can mark read **[M]**. Desktop: Cmd/Ctrl+J jumps to unread, Esc marks the conversation read, Shift+Esc everything (201374536).
- **Mark unread** from any message: Option/Alt-click, or the menu; phone: long-press > Mark unread (226410907, 201457107).

## 3. What is waiting for me
- **Activity** (tab on both): one feed of DMs, mentions, thread replies, reactions and invitations; an Unreads filter; a number counts unread items, including DMs. Replying marks an item read; on desktop R marks one and a checkbox all. Saved filtered views are made on desktop (19693583638803). Reactions do not add to badges **[S]**.
- Slack's designers describe four habits (keep, move, read, skim), say people steer by "zero unreads", and planned to fold the DMs tab into Activity (slack.design/?p=19931).
- **DMs tab:** DMs and small group DMs apart from channels, newest first with a preview **[M for layout]** (16764236868755).
- **Badges:** bold = something new; number = it is for you (DM, mention, followed thread) (360025446073).
- **Phone push** can be immediate, only once inactive on desktop, or delayed (360025446073).

## 4. Threads
- **Reply:** desktop, hover > thread icon (or T); it opens in a side panel **[M]**. Phone: tap the message, then type (115000769927).
- **Under the parent:** repliers' small avatars, reply count and time of last reply; click opens the thread **[M]**.
- **Also send to channel:** checkbox under the reply box, or afterwards from the reply's menu / long-press (115000769927).
- **Following:** in one-to-one DMs you hear of every thread reply; in groups only if you started, replied or were mentioned. Toggle per thread from its menu (115000769927).
- **Threads view** (Home > Threads): your threads, unread first, answer in place (115000769927).

## 5. Presence, typing, status
- A dot beside the name: active or away. Away after 30 idle minutes on desktop, or on closing the phone app; can be set by hand (201864558).
- **Status:** emoji plus text; the emoji follows your name everywhere; clears after a chosen time, can be scheduled, can pause notifications (201864558).
- **Typing:** a small line by the composer naming who, or "several people" **[M]**; can be turned off (213893898).
- No read receipts in Slack **[M]**.

## 6. Layout and the message toolbar
- **Clean** (default): avatar, name, time, roomy. **Compact:** no avatars, tighter. Changed on desktop only (213893898).
- Consecutive messages from one person share one avatar and name; a follow-on line shows its time on hover **[M]**.
- Centred day dividers reading Today, Yesterday or the date **[M]**; clicking one offers jumps (today, yesterday, last week, last month, beginning, a date) **[S]**.
- **Desktop hover toolbar:** three one-click reactions (your choice), add reaction, thread, forward, save, more. One click to react (360056881694 **[S]**, 202931348; the full button list is **[M]**). With a message focused: R react, T thread, E edit, U unread (201374536). Up arrow in an empty composer edits your last message.
- **Phone:** long-press gives frequent reactions on top and actions below; 2 touches to react. Long-press a reaction to see who (202931348).

## 7. Empty, loading and draft states
- No official page found. **[M]:** grey skeleton rows while loading; cheerful "all caught up" screens in Unreads and Catch up; the start of a DM introduces the person; a note to yourself explains its use.
- Unsent text is kept per conversation and listed under Drafts & Sent (201457107).

## Where messengers do better one-to-one
All **[M]** unless cited.
- **Swipe to reply with a quote** (WhatsApp, Signal, Telegram, iMessage): one gesture, and the answer stays in the flow. In a two-person chat a side thread hides replies. Tapping the quote jumps to the original (telegram.org/blog/replies-mentions-hashtags).
- **Ticks or "Read" under your message** (all four): answers "did they see it?". Should be switchable.
- **One list by recency with a last-message preview and count** (all four): with a dozen chats, no sections, Activity or DMs tab are needed. Pinning covers favourites.
- **All / Unread / Groups chips** (WhatsApp): catching up without a second screen (blog.whatsapp.com/find-messages-faster-with-chat-filters).
- **Scroll-to-bottom button with unread count, and an @ button stepping through mentions** (Telegram).
- **Presence under the name in the chat header** ("last seen", "typing…", "recording…"), also shown in the chat list (WhatsApp, Telegram).
- **Double-tap to react** (iMessage, Signal; Telegram's quick reaction): beats long-press then pick.
- **Times:** shown quietly in every bubble (WhatsApp, Signal) or revealed by dragging sideways (iMessage). Hover does not exist on a phone.

## Reading for small groups (my judgement)
Worth matching: a clear first-unread line with jump and Undo-able mark-read; mark unread; bold versus number; quoted reply plus threads that notify everyone in a DM; a switcher ordered by habit; a fast desktop hover bar. Likely unnecessary: custom sections, saved Activity views, scheduled statuses, two layout themes, separate Activity and DMs tabs.

## Not established
Thread preview, new-messages banner, day dividers, hover times, typing text, phone swipe-on-message gestures, loading and empty screens: check these in a real Slack before treating them as fact. Some sources are old.
