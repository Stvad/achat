/** Everyone who opens the app may have the source of the version they got (engine/README.md, License). */
export const SourceLink = () => (
  <a href={`https://github.com/Stvad/achat/tree/${__APP_VERSION__}`} target="_blank" rel="noreferrer noopener">Source code</a>
)
