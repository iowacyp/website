const { createGameAccess } = require('../lib/game-access');

exports.handler = createGameAccess('mission-ready', {
  index: 'index.html',
  handout: 'mission-ready-handout.pdf',
});
