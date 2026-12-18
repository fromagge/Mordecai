export interface AuthConfig {
  password: boolean;
  oidc: { label: string } | null;
}

export interface Me {
  name?: string;
  email?: string;
  subject?: string;
  method?: "password" | "oidc" | "forward";
  display_name?: string;
  avatar?: string;
}
