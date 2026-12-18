/**
 * The Solid 2 adapter for workpad template clients: `solid` and `useWorkpad`.
 *
 * Solid 2 adapter for workpad template clients.
 *
 *   // client.tsx
 *   import { solid, useWorkpad } from '@bigmistqke/workpad/solid'
 *   function Chart(props) { const wp = useWorkpad(); … }
 *   export default solid(Chart)
 *
 * The engine only knows mount(element, props, api); this turns a component into one and exposes
 * the api's events and theme as signals through context.
 */
import { createContext, createSignal, onSettled, useContext, type Component } from 'solid-js'
import { render } from '@solidjs/web'
import type {
  AttentionItem,
  ChatHandle,
  ChatMessage,
  ChatOptions,
  ClientApi,
  Delivery,
  FormStatus,
  Listener,
  Mount,
  Reactive,
  Theme,
  WpEvent,
} from '@bigmistqke/workpad'

export interface Workpad {
  /** this page's id */
  page: string
  /** every event recorded for this page. Reactive. */
  events(): WpEvent[]
  /** the latest event of a type, e.g. the last submit of a form. Reactive. */
  last(type: string): WpEvent | undefined
  /** record an event for this page */
  append: ClientApi['append']
  /** the theme in effect. Reactive. */
  theme(): Theme
  /** the agents waiting for answers on this page. Reactive. */
  listeners(): Listener[]
  /** the page's named forms and where each stands. Reactive. */
  forms(): FormStatus[]
  /** what waits for the reader on the page: questions, messages, changed blocks (see Api.attention). Reactive. */
  attention(): AttentionItem[]
  /** where each of the reader's events for an agent went, by its id (see Api.delivery). Reactive. */
  delivery(): ReadonlyMap<string, Delivery>
  /** a message's markdown as HTML, rendered by the server (see Api.markdown) */
  markdown: ClientApi['markdown']
  /** `markdown(text)` if rendered already, else undefined: to draw it in the same frame */
  markdownNow: ClientApi['markdownNow']
  /** an agent's chat message as a small page, rendered by the server (see Api.message) */
  message: ClientApi['message']
  /** `message(event)` if rendered already, else undefined: to draw it in the same frame */
  messageNow: ClientApi['messageNow']
  /** a short note in the page's corner (see Api.toast) */
  toast: ClientApi['toast']
  /** a path of the project's server as this page requests it, its base first (see Api.url) */
  url: ClientApi['url']
  /**
   * A chat on this page (Api.chat), its changing values as signals: its messages, those unread and
   * where the reader's latest went. Call it in a component: the signals stop with it.
   */
  chat(name: string, options?: ChatOptions): SolidChat
}

/** A chat's handle (ChatHandle) with its changing values as signals. */
export interface SolidChat extends Omit<ChatHandle, 'messages' | 'unread' | 'delivery'> {
  messages(): ChatMessage[]
  unread(): ChatMessage[]
  delivery(): Delivery | undefined
  /** the handle itself, its values Reactive */
  handle: ChatHandle
}

const WorkpadContext = createContext<Workpad>()

/** The page's events, theme, listeners, forms, what waits for the reader and deliveries, as signals. Use inside a component passed to solid(). */
export const useWorkpad = (): Workpad => useContext(WorkpadContext)

/** Turn a Solid component into a template client: `export default solid(MyComponent)`. */
export function solid<Props extends object>(Component: Component<Props>): Mount<Props> {
  return (element: HTMLElement, props: Props, api: ClientApi) =>
    render(() => {
      // each of the api's changing values (Reactive) as a signal, set on each change; what .on
      // returns stops it when the component goes
      // (boxed: a T that is a function would read as createSignal's function form)
      const signal = <T,>(value: Reactive<T>) => {
        const [get, set] = createSignal({ v: value() })
        onSettled(() => value.on(next => set({ v: next })))
        return () => get().v
      }
      const events = signal(api.events)
      const theme = signal(api.theme)
      const listeners = signal(api.listeners)
      const forms = signal(api.forms)
      const attention = signal(api.attention)
      const delivery = signal(api.delivery)
      const value: Workpad = {
        page: api.page,
        events,
        last: type => events().findLast(e => e.type === type),
        append: api.append,
        theme,
        listeners,
        forms,
        attention,
        delivery,
        markdown: api.markdown,
        markdownNow: api.markdownNow,
        message: api.message,
        messageNow: api.messageNow,
        toast: api.toast,
        url: api.url,
        chat(name, options) {
          const handle = api.chat(name, options)
          return {
            name: handle.name,
            send: handle.send,
            birth: handle.birth,
            markRead: handle.markRead,
            bindComposer: handle.bindComposer,
            messages: signal(handle.messages),
            unread: signal(handle.unread),
            delivery: signal(handle.delivery),
            handle,
          }
        },
      }
      return (
        <WorkpadContext value={value}>
          <Component {...props} />
        </WorkpadContext>
      )
    }, element)
}
