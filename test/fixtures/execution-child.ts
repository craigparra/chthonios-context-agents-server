// Faults for the supervisor tests only. Never launched by the production launcher.
const mode = process.argv[2];
process.once('message', raw => {
  const { channel } = JSON.parse(String(raw));
  const turn = JSON.stringify({ channel, seq: 1, body: { kind: 'turn' } });
  switch (mode) {
    case 'crash': process.exit(2);
    case 'disconnect':
      setInterval(() => {}, 1000);
      process.disconnect();
      break;
    case 'hang':
      setInterval(() => {}, 1000);
      process.send!(turn);
      break;
    case 'forged': process.send!(turn.replace(channel, 'wrong')); break;
    case 'oversize': process.send!(turn + ' '.repeat(65536)); break;
    case 'duplicate':
      process.send!(turn);
      process.send!(turn);
      break;
    case 'answer':
      process.once('message', reply => {
        const { body } = JSON.parse(String(reply));
        if (body.kind !== 'ok') process.exit(3);
        process.send!(JSON.stringify({ channel, seq: 2, body: JSON.parse(body.text) }), () => process.exit(0));
      });
      process.send!(turn);
      break;
    default: process.exit(4);
  }
});
