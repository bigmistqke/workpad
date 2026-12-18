/** Holds the page's client api for the chat's browser modules, set when the first island mounts. */

import type { ClientApi } from '@bigmistqke/workpad'

// the page's api as the islands get it: what useWorkpad leaves out (read marks, the page's updates)
let clientApi: ClientApi

export const setClientApi = (api: ClientApi) => {
  clientApi = api
}
/** Read when an island is used, not when it is imported: the api is set when the first one mounts. */
export const getClientApi = () => clientApi
