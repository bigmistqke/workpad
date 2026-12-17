import { defineConfig } from '@bigmistqke/workpad'
import terminal from '@bigmistqke/workpad/terminal'

// the built-in plugins, and the terminal drawer for the pad about acting
export default defineConfig({
  name: 'examples',
  plugins: [terminal()],
})
