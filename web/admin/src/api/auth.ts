// 登录账号（后台账号与权限，B）

export type Role = 'admin' | 'manager' | 'supervisor' | 'duty' | 'cs';

export interface Me {
  id: number;
  username: string;
  name: string;
  role: Role;
  role_name: string;
}
