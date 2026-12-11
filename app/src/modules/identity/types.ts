// Types owned by the `identity` package, split out of src/util/types.ts (CC-1312).
// Other packages import them from "@/modules/identity".

declare module "next-auth" {
  interface Session {
    user: {
      id: string;
      email: string;
      name: string;
      image: string;
      role: string;
    };
  }
}

export interface LangMap {
  [langCode: string]: string;
}

export interface Client {
  clientId: string;
  redirectUri: string;
  name: LangMap;
  description: LangMap;
}

export interface Authz {
  lastUsed: string | null;
  created: string;
  client: {
    clientId: string;
    redirectUri: string;
    name: LangMap;
    description: LangMap;
  };
}
