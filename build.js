'use strict';
/*
 * FractDith build script.
 * Concatenates build/part*.js  -> engine.js
 * Concatenates build/app_p*.js -> app.js
 * Join format: parts.join('\n') + '\n' (pure LF).
 * Usage: node build.js
 */
const fs = require('fs');
const path = require('path');
const root = __dirname;

const ENGINE_PARTS = ['part1', 'part2', 'part3', 'part4', 'part5',
    'part6', 'part7', 'part8', 'part9', 'part10'];
const APP_PARTS = ['app_p1', 'app_p2', 'app_p3', 'app_p4', 'app_p5', 'app_p6'];

function build(outName, parts) {
    const text = parts.map(n => fs.readFileSync(path.join(root, 'build', n + '.js'), 'utf8')).join('\n') + '\n';
    fs.writeFileSync(path.join(root, outName), text, 'utf8');
    console.log('built ' + outName + ': ' + parts.length + ' parts, ' + Buffer.byteLength(text, 'utf8') + ' bytes');
}

build('engine.js', ENGINE_PARTS);
build('app.js', APP_PARTS);