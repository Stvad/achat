#!/bin/bash
# Sets up the machine on which Claude works on requests. The cloud environment's own setup script only
# fetches this one from the main branch and runs it (docs/asking-claude.md), so a change here arrives
# by itself, when Anthropic renews its copy of the machine.
# These machines have Node 22 and 24, but the checks run on 26. Without a browser, Claude can't look at its work.
npm install --global n || true
N_PREFIX=/opt/node26 n install 26 || true
npx --yes playwright@1.64.0 install --with-deps chromium webkit || true

# Connects each session with its thread in the chat: what's written there reaches it, and what it does
# and says shows there. It does nothing in sessions that don't work on a request from the chat.
mkdir -p ~/.claude /opt/achat
curl -fsSL https://raw.githubusercontent.com/Stvad/achat/refs/heads/main/scripts/cloud-hook.mjs -o /opt/achat/hook.mjs || true
NODE=$(command -v node || echo /opt/node26/bin/node)
printf '#!/bin/sh\nexec %s /opt/achat/hook.mjs step "$@"\n' "$NODE" > /usr/local/bin/tell-chat
chmod +x /usr/local/bin/tell-chat
# A session that's done waits 20 minutes for more, so its hook gets half an hour. And it may do so more often
# than the 8 times in a row that Claude Code allows otherwise.
cat > ~/.claude/settings.json <<JSON
{
  "env": {"CLAUDE_CODE_STOP_HOOK_BLOCK_CAP": "1000"},
  "hooks": {
    "UserPromptSubmit": [{"hooks": [{"type": "command", "command": "$NODE /opt/achat/hook.mjs", "timeout": 60}]}],
    "PostToolUse": [{"hooks": [{"type": "command", "command": "$NODE /opt/achat/hook.mjs", "timeout": 60}]}],
    "PostToolUseFailure": [{"hooks": [{"type": "command", "command": "$NODE /opt/achat/hook.mjs", "timeout": 60}]}],
    "SubagentStop": [{"hooks": [{"type": "command", "command": "$NODE /opt/achat/hook.mjs", "timeout": 60}]}],
    "Stop": [{"hooks": [{"type": "command", "command": "$NODE /opt/achat/hook.mjs", "timeout": 1800}]}]
  }
}
JSON
