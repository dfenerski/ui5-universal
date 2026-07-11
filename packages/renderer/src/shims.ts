/**
 * happy-dom compatibility shims, applied from the Node side onto a freshly
 * created window (via the `beforeContentCallback` navigation hook) so the
 * application HTML stays 100% pristine. Both are no-ops on spec-compliant
 * DOM implementations.
 *
 * Gaps found empirically while booting OpenUI5 1.120–1.148 inside happy-dom v19:
 *  1. `Node.prototype.lookupNamespaceURI` is missing — used by UI5's
 *     XMLTemplateProcessor on XML view documents.
 *  2. The XML parser does not derive namespaceURI/localName/prefix from
 *     xmlns declarations — control modules then resolve to "null/App.js".
 *     The probe must test namespace INHERITANCE, not just the root element.
 */

/* eslint-disable @typescript-eslint/no-explicit-any */

export function applyShims(window: any): void {
    const NodeCtor = window.Node;
    if (NodeCtor && !NodeCtor.prototype.lookupNamespaceURI) {
        NodeCtor.prototype.lookupNamespaceURI = function (prefix: string | null): string | null {
            prefix = prefix || null;
            let node = this.nodeType === 9 ? this.documentElement : this;
            while (node && node.nodeType === 1) {
                if (node.attributes) {
                    for (let i = 0; i < node.attributes.length; i++) {
                        const attr = node.attributes[i];
                        if (prefix && attr.name === 'xmlns:' + prefix) return attr.value || null;
                        if (!prefix && attr.name === 'xmlns') return attr.value || null;
                    }
                }
                node = node.parentElement;
            }
            return null;
        };
    }

    const DOMParserCtor = window.DOMParser;
    if (!DOMParserCtor) return;
    const probe = new DOMParserCtor().parseFromString(
        '<p:a xmlns="urn:x" xmlns:p="urn:p"><b/></p:a>',
        'application/xml',
    );
    const root = probe.documentElement;
    const child = root.firstElementChild || root.children[0];
    if (root.namespaceURI === 'urn:p' && root.localName === 'a' && child && child.namespaceURI === 'urn:x') {
        return; // spec-compliant parser
    }

    const parse = DOMParserCtor.prototype.parseFromString;
    DOMParserCtor.prototype.parseFromString = function (str: string, type: string) {
        const doc = parse.call(this, str, type);
        if (type && type.indexOf('xml') !== -1 && doc.documentElement) {
            fixNamespaces(doc.documentElement, { '': null });
        }
        return doc;
    };

    function fixNamespaces(el: any, parentMap: Record<string, string | null>): void {
        const nsMap: Record<string, string | null> = Object.create(parentMap);
        for (let i = 0; i < el.attributes.length; i++) {
            const attr = el.attributes[i];
            if (attr.name === 'xmlns') nsMap[''] = attr.value || null;
            else if (attr.name.indexOf('xmlns:') === 0) nsMap[attr.name.slice(6)] = attr.value || null;
        }
        const tag: string = el.tagName;
        const colon = tag.indexOf(':');
        const prefix = colon > -1 ? tag.slice(0, colon) : '';
        const local = colon > -1 ? tag.slice(colon + 1) : tag;
        const ns = prefix in nsMap ? nsMap[prefix] : nsMap[''];
        if (el.namespaceURI !== ns) Object.defineProperty(el, 'namespaceURI', { value: ns, configurable: true });
        if (el.localName !== local) Object.defineProperty(el, 'localName', { value: local, configurable: true });
        if (prefix && el.prefix !== prefix) Object.defineProperty(el, 'prefix', { value: prefix, configurable: true });
        for (let i = 0; i < el.children.length; i++) fixNamespaces(el.children[i], nsMap);
    }
}
