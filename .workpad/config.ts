import { defineConfig } from '@bigmistqke/workpad'
import terminal from '@bigmistqke/workpad/terminal'
import claude from '@bigmistqke/workpad/claude'
import opencode from '@bigmistqke/workpad/opencode'
import toc from '@bigmistqke/workpad/toc'

// comments, forms, chats and the rest are built in
export default defineConfig({
  name: 'workpad',
  // an agent with this role hears only the pages it made, showed or checked
  roles: { own: { hears: 'own' } },
  plugins: [terminal(), claude(), opencode(), toc()],
  // the Mac mini's server, through an ssh tunnel: its pads are mini:<path>, such as mini:rg/develop/workpad-dev
  remotes: { mini: { type: 'ssh', host: 'puckey@puckeys-mac-mini.local', localPort: 4781 } },
})
