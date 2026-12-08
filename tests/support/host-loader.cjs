require('./die-with-parent.cjs')
// Does what the LiteSpeed and Passenger loaders do: whatever port the app asks for, it gets a private socket.
const http = require('node:http')
const listen = http.Server.prototype.listen
http.Server.prototype.listen = function (...args) {
  return listen.call(this, process.env.TEST_SOCKET, args.find((a) => typeof a === 'function'))
}
