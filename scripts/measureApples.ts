/** Uso: npm run apples — maçãs deixadas de lado, duração e vitórias. */
import { measure } from './missedApples';

console.log('padrão:', measure({}));
console.log('distribuição anterior (spawnOnFuturePath false):', measure({}, undefined, { spawnOnFuturePath: false }));
