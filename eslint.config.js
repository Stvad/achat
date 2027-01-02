import js from '@eslint/js'
import globals from 'globals'
import reactHooks from 'eslint-plugin-react-hooks'
import tseslint from 'typescript-eslint'
import commentHygiene from './eslint-rules/comment-hygiene.js'
import noWaiting from './eslint-rules/no-waiting.js'
import wholeChat from './eslint-rules/whole-chat.js'

const only = (allowed, message) => ({
  'no-restricted-imports': ['error', {patterns: [{regex: allowed, message}]}],
})

export default tseslint.config(
  {ignores: ['dist/**', '.local/**', '.wrangler/**', '.claude/**', 'src/facets/**', 'src/engine/generated/**']},
  js.configs.recommended,
  ...tseslint.configs.recommended,
  {
    files: ['src/**/*.{ts,tsx}'],
    plugins: {'react-hooks': reactHooks},
    rules: {'react-hooks/rules-of-hooks': 'error', 'react-hooks/exhaustive-deps': 'error'},
  },
  {
    plugins: {comments: commentHygiene},
    rules: {
      'comments/no-invisible-jsdoc': 'error',
      'comments/no-review-provenance': 'error',
    },
  },
  {
    files: ['**/*.{test,testing}.{ts,tsx,mjs}', '**/*.scenario.mjs', 'scripts/browser/asleep.mjs', 'engine-tests/**/*.ts'],
    plugins: {tests: {rules: {...noWaiting.rules, ...wholeChat.rules}}},
    rules: {'tests/no-waiting': 'error', 'tests/whole-chat': 'error'},
    linterOptions: {reportUnusedDisableDirectives: 'error'},
  },
  {
    files: ['engine-tests/**/*.ts'],
    ignores: ['**/*.test.ts', 'engine-tests/watched.ts', 'engine-tests/untilTimeIsUp.ts'],
    rules: {'no-restricted-syntax': ['error', {selector: 'Program > ExpressionStatement > CallExpression[callee.name=/^(before|after|around)(Each|All)$/]', message: 'This would be only for the first file in a process. Call it from engine-tests/watched.ts, which runs again for each.'}]},
  },
  {files: ['eslint-rules/**'], rules: {'no-irregular-whitespace': ['error', {skipComments: true}]}},
  {files: ['**/*.{js,mjs}'], languageOptions: {globals: {...globals.node, ...globals.browser}}},
  {files: ['public/sw.js', 'public/sw/*.js'], languageOptions: {globals: globals.serviceworker}},

  {
    files: ['src/**/*.{ts,tsx}'],
    ignores: ['**/*.{test,testing}.{ts,tsx}', 'src/engine/**', 'src/chat/sealed.ts'],
    rules: {'no-restricted-syntax': ['error', {selector: "MemberExpression[property.name='setSealedData']", message: 'Use `saveSealed` (src/chat/sealed.ts), which saves nothing that can’t be encrypted.'}]},
  },

  {
    files: ['src/**/*.{ts,tsx}'],
    ignores: ['**/*.{test,testing}.{ts,tsx}'],
    rules: {
      'no-restricted-globals': ['error', ...['alert', 'confirm', 'prompt'].map(name => ({name, message: 'This stops the page and looks like the browser’s. Use `ask` (src/app/ask.tsx).'}))],
      'no-restricted-properties': ['error', ...['window', 'globalThis', 'self'].flatMap(object => ['alert', 'confirm', 'prompt'].map(property => ({object, property, message: 'Use `ask` (src/app/ask.tsx).'})))],
    },
  },

  // The dependency arrow: engine → chat → app → features. See docs/architecture.md.
  {
    // Features are written against the same surface extensions will get. If one needs
    // something that isn't here, add it to the chat API or an extension point.
    files: ['src/features/**/*.{ts,tsx}'],
    ignores: ['**/*.{test,testing}.{ts,tsx}'],
    rules: only(
      '^(?!react$|mediabunny$|acorn$|highlight\\.js/|emojibase-data/|\\./|\\.\\./(?!\\.|engine|chat|app|facets)|\\.\\./\\.\\./\\.\\./shared/(codeFile|extension|workshop)$|@/chat/(api|hash|withoutKeys|words)$|@/app/(actions|arrangeRooms|ask|attendance|carefulJump|context|dates|extensionPoints|gestures|leave|openPlaces|route|save|sentMark|shortcuts|stayOpen|ActionSheet|Boundary|Instead|Picture|RoomPicker|pictureText|QuoteWarning|SettingsSection|Sheet|TrustSign|When|settled|useLasting|useSuggestions)$|@/facets/)',
      'Features may import only react, mediabunny, acorn, highlight.js, emoji data, each other, @/chat/api, @/chat/hash, @/chat/withoutKeys, @/chat/words, @/facets, and actions, arrangeRooms, ask, attendance, carefulJump, context, dates, extensionPoints, gestures, leave, openPlaces, route, save, shortcuts, stayOpen, ActionSheet, Boundary, Instead, Picture, pictureText, QuoteWarning, RoomPicker, sentMark, SettingsSection, Sheet, TrustSign, When, settled, useLasting and useSuggestions from @/app, and shared/codeFile, shared/extension and shared/workshop.',
    ),
  },
  {
    // These outlive the UI framework and the Matrix engine, either of which may be replaced.
    files: ['src/features/{pushTestDevice,pushSubscription,pushTrouble,messagePush,reminderPush}.ts', 'worker/*.ts'],
    ignores: ['**/*.test.ts', '**/*.testing.ts'],
    rules: only('^(?!\\.\\./merge/serve$|\\.\\./\\.\\./public/sw/kept\\.js$|\\./(answer|claude/index|database|deliveryTest|matrixPush|packed|webpush|reminders|pushSubscription|pushTrouble|messagePush)(\\.ts)?$)', 'Push code may use only the platform and other push code.'),
  },
  {
    files: ['worker/claude/*.ts'],
    ignores: ['**/*.test.ts', '**/*.testing.ts'],
    rules: only('^(?!\\./[a-z]+$|\\.\\./database$|\\.\\./\\.\\./shared/[a-z]+$|\\.\\./\\.\\./merge/door$)', 'Claude’s part of the Worker may use only itself, the database, and what it shares with the app.'),
  },
  {
    files: ['merge/*.ts'],
    ignores: ['**/*.test.ts'],
    rules: only('^(?!\\./[a-z]+$|\\.\\./worker/database$)', 'What decides about merging with a passkey uses nothing else, so that a change to anything else can’t change it unnoticed.'),
  },
  {
    // Runs in the app and in the Worker, so it can't rely on anything that only one of them has.
    files: ['shared/**/*.ts'],
    ignores: ['**/*.test.ts'],
    rules: only('^(?!\\./[a-z]+$)', 'What the app and the Worker share may use only itself.'),
  },
  {
    files: ['src/chat/**/*.ts', 'src/engine/**/*.ts'],
    rules: only('^(@/app/|@/features|\\.\\./app|\\.\\./features)', 'The engine and chat layers must not know about the UI.'),
  },
  {
    // App.tsx is the composition root: the one place that sees every layer.
    files: ['src/app/**/*.{ts,tsx}'],
    ignores: ['src/app/App.tsx', 'src/app/*.test.{ts,tsx}'],
    rules: only('^(@/features|@/engine/generated)', 'The app shell reaches the engine through @/chat/api and features through facets.'),
  },
)
