export * from "./daemon-client-core.js";
export { parseRelayAuthFailure, RelayAuthError } from "./daemon-client-relay-e2ee-transport.js";
import { DaemonClientCore, type DaemonClientConfig } from "./daemon-client-core.js";
import { strictProtocolCodec } from "./daemon-protocol-codec-strict.js";

export class DaemonClient extends DaemonClientCore {
  constructor(config: DaemonClientConfig) {
    super({
      ...config,
      protocolCodec: config.protocolCodec ?? strictProtocolCodec,
    });
  }
}
