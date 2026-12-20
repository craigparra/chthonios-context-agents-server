// Prints one request Event for smoke.sh.
import { request } from '../live-fixture.ts';
console.log(JSON.stringify(request()));
