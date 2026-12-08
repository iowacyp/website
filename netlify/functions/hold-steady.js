const { createGameAccess } = require('../lib/game-access');

exports.handler = createGameAccess('hold-steady', {
  index: 'index.html',
});
