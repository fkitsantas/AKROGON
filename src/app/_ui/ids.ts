// A well-formed id as the pages read it from an address. Display only: every service checks the id again and refuses a malformed one.
export const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/
