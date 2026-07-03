export type ShareFile = {
  path: string;
  contentBase64: string;
  mode?: number;
  root?: "agent" | "home";
};

export type ShareProfile = {
  schemaVersion: 1;
  tool: "pi-share";
  name: string;
  createdAt: string;
  source: {
    platform: NodeJS.Platform | string;
    hostname?: string;
  };
  files: ShareFile[];
  excluded: string[];
  warnings: string[];
};

export type ShareEnvelope = {
  schemaVersion: 1;
  name: string;
  encoding: "gzip+base64";
  encrypted: false;
  payload: string;
};

export type EncryptedShareEnvelope = {
  schemaVersion: 1;
  name: string;
  encoding: "gzip+base64";
  encrypted: true;
  crypto: {
    algorithm: "aes-256-gcm";
    kdf: "scrypt";
    saltBase64: string;
    ivBase64: string;
    tagBase64: string;
  };
  payload: string;
};

export type AnyShareEnvelope = ShareEnvelope | EncryptedShareEnvelope;

export type UploadResponse = {
  id: string;
  name: string;
  expiresAt?: string | null;
  deleteToken: string;
  importCommand: string;
};

export type ShareMetadata = {
  id: string;
  name: string;
  encrypted: boolean;
  size: number;
  createdAt: string;
  expiresAt?: string | null;
  downloadCount: number;
};
