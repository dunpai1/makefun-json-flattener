// make.fun entry: fastest nested JSON flattener.
import { readFileSync, writeFileSync } from 'node:fs';

// Keep this test non-global so repeated calls do not advance lastIndex.
const quoteNeeded = /[",\r\n]/;
const doubleQuote = /"/g;

function csv(text) {
  return quoteNeeded.test(text)
    ? '"' + text.replace(doubleQuote, '""') + '"'
    : text;
}

// Only unusually deep arrays take this fallback. Scalars still use the
// native serializer, preserving JSON.stringify escaping and number formats.
function stringifyDeepArray(root) {
  const pieces = ['['];
  const objects = [root];
  const keyLists = [null];
  const indices = [0];
  let depth = 0;

  while (depth >= 0) {
    const object = objects[depth];
    const keys = keyLists[depth];
    const index = indices[depth];
    const length = keys === null ? object.length : keys.length;
    if (index === length) {
      pieces.push(keys === null ? ']' : '}');
      --depth;
      continue;
    }

    indices[depth] = index + 1;
    if (index !== 0) pieces.push(',');
    let value;
    if (keys === null) {
      value = object[index];
    } else {
      const key = keys[index];
      pieces.push(JSON.stringify(key), ':');
      value = object[key];
    }

    if (value !== null && typeof value === 'object') {
      const isArray = Array.isArray(value);
      pieces.push(isArray ? '[' : '{');
      ++depth;
      objects[depth] = value;
      keyLists[depth] = isArray ? null : Object.keys(value);
      indices[depth] = 0;
    } else {
      pieces.push(JSON.stringify(value));
    }
  }
  return pieces.join('');
}

function arrayText(value) {
  try {
    return JSON.stringify(value);
  } catch (error) {
    if (!(error instanceof RangeError)) throw error;
    return stringifyDeepArray(value);
  }
}

function convert(rows) {
  const rowCount = rows.length;
  if (rowCount === 0) return '';

  const columns = [];
  const columnIds = new Map();
  // Reused frames: object, keys, next index, and path prefix.
  const stack = [];

  for (let r = 0; r < rowCount; ++r) {
    let object = rows[r];
    let keys = Object.keys(object);
    let index = 0;
    let prefix = '';
    // Store only present fields as (column ID, CSV text) pairs; missing
    // columns stay implicit until the shared output cells are populated.
    const flat = [];

    for (;;) {
      if (index === keys.length) {
        if (stack.length === 0) break;
        prefix = stack.pop();
        index = stack.pop();
        keys = stack.pop();
        object = stack.pop();
        continue;
      }

      const key = keys[index++];
      const value = object[key];
      const path = prefix + key;
      let text;

      if (value === null) {
        text = '';
      } else if (typeof value === 'object') {
        if (!Array.isArray(value)) {
          const childKeys = Object.keys(value);
          if (childKeys.length !== 0) {
            stack.push(object, keys, index, prefix);
            object = value;
            keys = childKeys;
            index = 0;
            prefix = path + '.';
          }
          continue;
        }
        text = csv(arrayText(value));
      } else if (typeof value === 'string') {
        text = csv(value);
      } else {
        text = String(value);
      }

      let id = columnIds.get(path);
      if (id === undefined) {
        id = columns.length;
        columnIds.set(path, id);
        columns.push(path);
      }
      flat.push(id, text);
    }
    // Release the original object tree after flattening its row.
    rows[r] = flat;
  }

  columns.sort();
  const columnCount = columns.length;
  const positions = new Uint32Array(columnCount);
  for (let c = 0; c < columnCount; ++c) {
    const name = columns[c];
    positions[columnIds.get(name)] = c;
    columns[c] = csv(name);
  }
  columnIds.clear();

  // The final empty entry supplies the last CRLF without another output copy.
  const lines = new Array(rowCount + 2);
  lines[0] = columns.join(',');
  const cells = new Array(columnCount).fill('');
  for (let r = 0; r < rowCount; ++r) {
    const flat = rows[r];
    for (let i = 0; i < flat.length; i += 2) {
      cells[positions[flat[i]]] = flat[i + 1];
    }
    lines[r + 1] = cells.join(',');
    // Clear only present fields; absent fields are already empty.
    for (let i = 0; i < flat.length; i += 2) {
      cells[positions[flat[i]]] = '';
    }
    rows[r] = null;
  }
  lines[rowCount + 1] = '';
  return lines.join('\r\n');
}

// The stdin path needs one length comparison and no argument array copy.
const fileMode = process.argv.length === 4;
const output = convert(JSON.parse(readFileSync(fileMode ? process.argv[2] : 0, 'utf8')));
writeFileSync(fileMode ? process.argv[3] : 1, output);
