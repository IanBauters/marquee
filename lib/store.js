'use strict';
const fs = require('fs');
const path = require('path');
const config = require('./config');

const file = path.join(config.dataDir, 'state.json');

let state = { movies: {}, series: {}, history: [] };

function load() {
  try {
    fs.mkdirSync(config.dataDir, { recursive: true });
    if (fs.existsSync(file)) {
      const parsed = JSON.parse(fs.readFileSync(file, 'utf8'));
      state = Object.assign({ movies: {}, series: {}, history: [] }, parsed);
    }
  } catch (err) {
    console.error('[store] could not read state.json, starting empty:', err.message);
  }
  return state;
}

function save() {
  const tmp = file + '.tmp';
  fs.writeFileSync(tmp, JSON.stringify(state, null, 2));
  fs.renameSync(tmp, file);
}

function get() { return state; }

function addHistory(entry) {
  state.history.unshift(Object.assign({ at: new Date().toISOString() }, entry));
  state.history = state.history.slice(0, 100);
}

module.exports = { load, save, get, addHistory };
