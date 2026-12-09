'use strict';
const { DOMParser, XMLSerializer } = require('@xmldom/xmldom');
// Resolve every resource while it still has its original URL base. Only opaque local
// gateway addresses are handed to FFmpeg; account and addon tokens stay in Node.
function rewriteManifest(text, source, relay) {
  if (text.trimStart().startsWith('#EXTM3U')) {
    return text.split(/\r?\n/).map(line => {
      if (!line || !line.trim()) return line;
      if (line.startsWith('#')) return line.replace(/URI="([^"]+)"/g, (_all, url) => `URI="${relay(new URL(url, source).href)}"`);
      return relay(new URL(line.trim(), source).href);
    }).join('\n');
  }
  if (/<!DOCTYPE|<!ENTITY/i.test(text)) throw new Error('DASH entities are not supported.');
  const doc = new DOMParser({ onError: () => { throw new Error('DASH XML is invalid.'); } }).parseFromString(text, 'application/xml');
  if (doc.documentElement.localName !== 'MPD' || doc.documentElement.getAttribute('type') === 'dynamic') throw new Error('DASH requires a static audio manifest.');
  function walk(node, base) {
    const children = Array.from(node.childNodes).filter(c => c.nodeType === 1);
    if (node.localName === 'ContentProtection') throw new Error('Encrypted DASH audio is not supported.');
    const xmlBase = node.getAttribute('xml:base'); if (xmlBase) { base = new URL(xmlBase, base).href; node.removeAttribute('xml:base'); }
    const bases = children.filter(c => c.localName === 'BaseURL');
    const effective = bases.length ? new URL(bases[0].textContent.trim(), base).href : base;
    for (const b of bases) b.textContent = relay(new URL(b.textContent.trim(), base).href);
    for (const name of ['media', 'initialization', 'sourceURL', 'index', 'href']) {
      if (node.hasAttribute(name) && node.getAttribute(name)) node.setAttribute(name, relay(new URL(node.getAttribute(name), effective).href));
    }
    for (const child of children) if (child.localName !== 'BaseURL') walk(child, effective);
  }
  walk(doc.documentElement, source);
  return new XMLSerializer().serializeToString(doc);
}
module.exports = { rewriteManifest };
