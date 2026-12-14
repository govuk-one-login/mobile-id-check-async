import {
  IMakeProxyRequest,
  ProxyRequestService,
} from "./proxyRequestService/proxyRequestService";

export interface IMockProxyDependencies {
  env: NodeJS.ProcessEnv;
  proxyRequestService: () => IMakeProxyRequest;
}

export const dependencies: IMockProxyDependencies = {
  env: process.env,
  proxyRequestService: () => new ProxyRequestService(),
};
