'use strict';

// Library entry: require('spirit-md') has no side effects.
const spirit = require('./spirit');
const validate = require('./validate');
const mcp = require('./mcp');

module.exports = { ...spirit, ...validate, mcp };
