const { createGameAccess } = require('../lib/game-access');

exports.handler = createGameAccess('build-your-future', {
  index: 'index.html',
  play: 'play.html',
});
