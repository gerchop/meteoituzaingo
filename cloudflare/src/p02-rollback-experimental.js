// LOCAL TEST ONLY. This wrapper has not been approved for deployment.
import previous from './production-reference.js';

function restricted(env) {
  return { ...env,
    ROLLUP_AUTO_CERTIFICATION_ENABLED: 'false',
    ROLLUP_AUTO_CAPTURE_CHAINED_CERTIFICATION_ENABLED: 'false',
    ROLLUP_AUTO_CLOSED_CERTIFICATION_ENABLED: 'false',
    ROLLUP_EXTRAORDINARY_CERTIFICATION_ENABLED: 'false'
  };
}

export default {
  fetch(request, env, ctx) {
    if (request.method !== 'GET' && new URL(request.url).pathname.startsWith('/api/admin/weather-rollups/')) {
      return new Response('Historical maintenance temporarily disabled', {status:503});
    }
    return previous.fetch(request, restricted(env), ctx);
  },
  scheduled(event, env, ctx) {
    if (event.cron === '27 3 * * *') return;
    return previous.scheduled(event, restricted(env), ctx);
  }
};
