import { defineConfig } from '@bigmistqke/whiteboard'
import terminal from '@bigmistqke/whiteboard/terminal'
import claude from '@bigmistqke/whiteboard/claude'
import opencode from '@bigmistqke/whiteboard/opencode'
import toc from '@bigmistqke/whiteboard/toc'

// comments, forms, chats and the rest are built in
export default defineConfig({
  name: 'whiteboard',
  plugins: [terminal(), claude(), opencode(), toc()],
})
