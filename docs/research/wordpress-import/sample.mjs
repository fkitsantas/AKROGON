// Invented content for a fictional lodge. No real lodge, no UGLE branding. Used by every theme alike.
export const SITE = {
  name: 'Hollow Oak Lodge No. 9999',
  tagline: 'A fictional lodge for testing themes',
  number: '9999',
  url: 'https://lodge.example',
  menus: { main: [
    { label: 'Home', url: '/' }, { label: 'About us', url: '/about' }, { label: 'News', url: '/news' },
    { label: 'Events', url: '/events' }, { label: 'Contact', url: '/contact' }, { label: 'Members login', url: '/members' },
  ] },
}
const h = (t) => `<h2 class="wp-block-heading">${t}</h2>`
export const PAGES = {
  home: { title: 'Welcome to Hollow Oak Lodge', slug: '', url: '/', date: '2026-12-01T00:00:00Z', author: 'The Secretary', category: '', body:
    `<p>Hollow Oak Lodge No. 9999 is an invented lodge that exists only to test website themes. We meet four times a year in the Oak Room.</p>${h('Who we are')}<p>A friendly group of friends who enjoy good company, charity work and a shared supper after each meeting.</p><ul class="wp-block-list"><li>Meetings: second Thursday of March, June, September and December</li><li>Dress: dark suit</li><li>Visitors: please write to the Secretary first</li></ul>${h('Interested in joining?')}<p>Use the contact page to ask for a conversation. There is no obligation.</p>` },
  page: { title: 'About us', slug: 'about', url: '/about', date: '2026-11-20T00:00:00Z', author: 'The Secretary', category: 'Lodge', body:
    `<p>The lodge was invented on a wet afternoon in December 2026. Its history is therefore short, and entirely made up.</p>${h('Our officers')}<p>The Worshipful Master, the Wardens and the Secretary are all fictional people, and so are their stories.</p><blockquote class="wp-block-quote"><p>A good test page needs a quotation, so here is one.</p><cite>An invented member</cite></blockquote>${h('Charity')}<p>Each year the lodge pretends to raise money for a pretend charity, and reports the sum at the December meeting.</p><p>Read more on the <a href="/news">news page</a> or write to us through the <a href="/contact">contact page</a>.</p>` },
  news: { title: 'News', slug: 'news', url: '/news', date: '2026-12-05T00:00:00Z', author: 'The Secretary', category: 'News', body: '' },
  event: { title: 'Installation meeting, 11 March 2027', slug: 'installation-2027', url: '/events/installation-2027', date: '2026-12-02T00:00:00Z', author: 'The Secretary', category: 'Events', body:
    `<p><strong>When:</strong> Thursday 11 March 2027, 6.30 pm.</p><p><strong>Where:</strong> The Oak Room, 1 Imaginary Street, Anytown.</p>${h('What to expect')}<p>The meeting is followed by a supper in the dining room. Please tell the Secretary about any dietary needs by the end of February.</p><p>Visitors are welcome by prior arrangement.</p>` },
  contact: { title: 'Contact', slug: 'contact', url: '/contact', date: '2026-11-21T00:00:00Z', author: 'The Secretary', category: '', body:
    `<p>Write to the Secretary at <a href="mailto:secretary@lodge.example">secretary@lodge.example</a>, or ring 01234 567890 (not a real number).</p>${h('Where we meet')}<p>The Oak Room<br>1 Imaginary Street<br>Anytown AB1 2CD</p>${h('Enquiries')}<p>We usually reply within a few days. Please give your name and a way to reach you.</p>` },
  404: { title: 'Page not found', slug: '404', url: '/404', date: '2026-12-01T00:00:00Z', author: '', category: '', body:
    `<p>The page you asked for is not here. It may have been moved, or the address may be wrong.</p><p><a href="/">Back to the home page</a></p>` },
}
export const NEWS = [
  { title: 'Annual charity evening raises an imaginary sum', url: '/news/charity', date: '2026-12-05T00:00:00Z', excerpt: 'An evening of music and supper for a made-up cause, with thanks to everyone who did not really attend.', author: 'The Secretary', category: 'News' },
  { title: 'New dining room chairs', url: '/news/chairs', date: '2026-11-18T00:00:00Z', excerpt: 'The Oak Room has twenty-four new chairs. Please treat them kindly.', author: 'The Treasurer', category: 'News' },
  { title: 'Visit from a neighbouring lodge', url: '/news/visit', date: '2026-10-09T00:00:00Z', excerpt: 'Brethren from an equally fictional lodge joined our September meeting and stayed for supper.', author: 'The Secretary', category: 'Events' },
  { title: 'Summer picnic photographs', url: '/news/picnic', date: '2026-07-22T00:00:00Z', excerpt: 'A few words about the picnic. The photographs are not included in this test.', author: 'The Almoner', category: 'News' },
]
