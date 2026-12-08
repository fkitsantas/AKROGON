// Preloaded in front of launcher/app.js, in the place of the cPanel loader. The launcher sets PORT=1 so that the address
// Next fetches for a Server Action redirect (with the session cookie) leads nowhere (docs/deployment-strategy.md, "The
// launcher is a security control"). So when Next asks for port 1, listen on the container's port instead, and let
// address() answer as a socket path does: Next then keeps http://127.0.0.1:1 as its own address, as under the cPanel loaders.
const net = require('node:net')
const listen = net.Server.prototype.listen

net.Server.prototype.listen = function (port, ...rest) {
  if (port !== 1) return listen.call(this, port, ...rest)
  this.address = () => '/akrogon/listen'
  return listen.call(this, 3000, '0.0.0.0', ...rest.filter((a) => typeof a === 'function'))
}
