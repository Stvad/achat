/**
 * @name Evening
 * @description Warm colours, for a light and for a dark screen.
 */

// The names are those of the colours in src/styles.css.
export default ({themesFacet}) => themesFacet.of({
  id: 'evening',
  colours: {
    bg: {light: '#fbeee0', dark: '#1d1512'},
    panel: {light: '#fff8ef', dark: '#2a1e19'},
    mine: {light: '#f7d8bd', dark: '#54331f'},
    accent: {light: '#96451a', dark: '#f0a873'},
    'on-accent': {light: '#fff8ef', dark: '#2a1509'},
    line: {light: '#ecd9c4', dark: '#43322a'},
    quiet: {light: '#6b5c50', dark: '#b8a698'},
  },
})
