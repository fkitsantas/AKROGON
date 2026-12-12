// A well-formed lowercase uuid, as the app makes them. Shared by every layer that reads an id from outside.
export const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/
