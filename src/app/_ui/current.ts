// The current item of the menu from the address. A page under an item names itself (/offices/<id>); when the menu has no such item, its parent is current (/offices).
export const currentItem = (path: string, hrefs: readonly string[]): string => (hrefs.includes(path) ? path : path.replace(/\/[^/]+$/, ''))
