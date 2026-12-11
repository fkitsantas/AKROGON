// The page event that carries the unread count from LiveNotices to the Notices link in the menu (the number is a plain integer, nothing else).
export const UNREAD_EVENT = 'akrogon:unread'
export const sendUnread = (n: number) => window.dispatchEvent(new CustomEvent<number>(UNREAD_EVENT, { detail: n }))
