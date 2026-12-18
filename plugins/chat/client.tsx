/**
 * The chat block's browser islands: a chat, and the list of chats whose block is gone.
 *
 * The chat block's islands (drawn by the modules in client/): a chat, or the list of chats whose block is gone.
 */
import { solid } from '@bigmistqke/workpad/solid'
import type { Mount } from '@bigmistqke/workpad'
import type { ChatProps } from './index'
import { setClientApi } from './client/api'
import { Chat } from './client/chat'
import { Gone } from './client/gone'

const mountChat = solid(Chat)
const mountGone = solid(Gone)

/** The chat's islands: a chat (the thread block), or the list of chats whose block is gone. */
const mount: Mount<ChatProps | { gone: true }> = (el, props, api) => {
  setClientApi(api)
  return 'gone' in props ? mountGone(el, {}, api) : mountChat(el, props, api)
}
export default mount
