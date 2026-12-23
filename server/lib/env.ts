export function isProductionMode(): boolean {
  const nodeEnv = (process.env.NODE_ENV || '').trim().toLowerCase();
  const appEnv = (process.env.APP_ENV || '').trim().toLowerCase();
  return nodeEnv === 'production' || appEnv === 'production';
}

export function getAppEnvironment(): 'production' | 'demo' {
  return isProductionMode() ? 'production' : 'demo';
}

/**
 * Garde-fou production : sans secrets de session stables, les tokens HMAC
 * (staff + client) sont signés avec une valeur aléatoire recréée à chaque
 * démarrage — toutes les sessions seraient invalidées à chaque restart
 * (et seraient incohérentes en multi-instance). On refuse de démarrer
 * plutôt que de servir un service cassé silencieusement.
 */
export function assertProductionSecrets(): void {
  if (!isProductionMode()) return;
  const missing = ['SESSION_SECRET', 'CUSTOMER_SESSION_SECRET'].filter(
    (name) => !(process.env[name] || '').trim()
  );
  if (missing.length > 0) {
    throw new Error(
      `Configuration production incomplète : ${missing.join(', ')} requis. ` +
        'Générez-les avec « openssl rand -hex 32 » et ajoutez-les à l\'environnement du serveur.'
    );
  }
}
