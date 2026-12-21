/*
 * Circular doubly linked loops used by the CAMP skeleton.
 * Ported from org.twak.utils.collections.Loop (GenerateRoof 5.3.1, Apache 2.0).
 */

export class CampLoop {
  constructor() {
    this.start = null;
  }

  append(value) {
    if (this.start == null) {
      const node = { me: value, next: null, prev: null };
      node.next = node;
      node.prev = node;
      this.start = node;
      return node;
    }
    const node = { me: value, next: this.start, prev: this.start.prev };
    this.start.prev.next = node;
    this.start.prev = node;
    return node;
  }

  /** @returns {Array<object>} */
  nodes() {
    const out = [];
    if (this.start == null) {
      return out;
    }
    let node = this.start;
    do {
      out.push(node);
      node = node.next;
    } while (node !== this.start);
    return out;
  }

  /** @returns {Array<*>} */
  values() {
    return this.nodes().map((node) => node.me);
  }

  count() {
    return this.values().length;
  }

  remove(node) {
    if (node === this.start) {
      this.start = node.prev === node ? null : node.prev;
    }
    node.prev.next = node.next;
    node.next.prev = node.prev;
  }

  reverse() {
    if (this.start == null) {
      return this;
    }
    let node = this.start;
    do {
      const tmp = node.next;
      node.next = node.prev;
      node.prev = tmp;
      node = node.prev;
    } while (node !== this.start);
    return this;
  }
}
