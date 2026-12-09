// Two offices are the same if their names are, ignoring case: the database key compares bytes and does not know that.
export const sameName = (a: string, b: string) => a.toLocaleLowerCase('en') === b.toLocaleLowerCase('en')
