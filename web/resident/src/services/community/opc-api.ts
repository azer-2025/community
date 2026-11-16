import { api } from '../../api/client';
import { type Person, uploadPhoto } from './api';

/**
 * 接单赚钱（D-124、D-140、D-149，backend/app/routers/opc.py；代码里的域名还叫 opc）。
 * 找人帮忙（需求广场）还是 /api/community/posts?kind=help（./api.ts 的 listPosts）。
 */
const O = '/api/opc';

export interface StudioService {
  name: string;
  price: string;
}

/** 主页上的一张照片（中台压好的大图、缩略图临时链接，6 小时有效） */
export interface StudioPhoto {
  id: number;
  url: string;
  thumb: string;
  width: number;
  height: number;
}

export type PhotoKind = 'avatar' | 'work' | 'cert';

/** 手艺人主页 */
export interface Studio {
  id: number;
  /** 招牌名 */
  name: string;
  field: string;
  field_name: string;
  intro: string;
  /** 有空的时间，可能是空的 */
  available: string;
  services: StudioService[];
  tags: string[];
  owner: Person;
  /** 帮过几次（被选中、已解决的需求帖，现算） */
  done: number;
  /** 社区推荐（运营在后台开），排在最前、标「推荐」 */
  pinned: boolean;
  /** 上线第几天；还没上线是 0 */
  days: number;
  /** 本人照片，没传是 null（用分类 emoji 方块） */
  avatar: StudioPhoto | null;
  /** 作品照片，按手艺人排的顺序 */
  works: StudioPhoto[];
  /** 从业年限，没填是 null */
  years: number | null;
  /** 服务范围：home / shop / online */
  scopes: string[];
  scope_names: string[];
  /** 已上线且传了证书（社区运营审过）：显示「已核验证书」；证书照片邻居看不到 */
  cert: boolean;
}

export interface MyStudio extends Studio {
  status: 'pending' | 'approved' | 'rejected';
  status_name: string;
  reject_reason: string;
  updated_at: string;
  /** 资质证书照片：只给自己和社区运营看 */
  certs: StudioPhoto[];
}

export interface OpcMeta {
  overview: { studios: number; open_needs: number; solved_this_month: number };
  fields: Record<string, string>;
  status: Record<string, string>;
  /** 服务范围：上门、到店、线上 */
  scopes: Record<string, string>;
  limits: Record<
    | 'name'
    | 'intro'
    | 'available'
    | 'services'
    | 'service_name'
    | 'service_price'
    | 'tags'
    | 'tag'
    | 'works'
    | 'certs'
    | 'years'
    | 'photo_mb',
    number
  >;
  mine: MyStudio | null;
}

export const getOpcMeta = () => api<OpcMeta>(`${O}/meta`);
export const listStudios = (field = '') => api<Studio[]>(`${O}/studios${field ? `?field=${field}` : ''}`);
export const getStudio = (id: number) =>
  api<(Studio & { mine: false }) | (MyStudio & { mine: true })>(`${O}/studios/${id}`);
export const saveStudio = (body: {
  name: string;
  field: string;
  intro: string;
  available: string;
  services: StudioService[];
  tags: string[];
  years: number | null;
  scopes: string[];
  /** 主页挂哪些照片（编号按展示顺序）；不带照片不动 */
  photos?: { avatar: number | null; works: number[]; certs: number[] };
}) => api<MyStudio>(`${O}/studio`, { method: 'PUT', json: body });

/** 传一张主页照片：直传 → 中台压好，先是草稿，提交主页时带上编号才挂上去（D-149） */
export async function addStudioPhoto(photo: Blob, kind: PhotoKind) {
  const file_id = await uploadPhoto(O, photo);
  return api<StudioPhoto & { kind: PhotoKind }>(`${O}/photos`, { method: 'POST', json: { file_id, kind } });
}
/** 删一张还没提交的草稿照片 */
export const dropStudioPhoto = (id: number) => api<void>(`${O}/photos/${id}`, { method: 'DELETE' });
/** 从手艺人主页发了需求后调：给手艺人发消息请他来接 */
export const inviteStudio = (id: number, post_id: number) =>
  api<void>(`${O}/studios/${id}/invite`, { method: 'POST', json: { post_id } });

/** 技能培训的一门课（D-144）：学费开课当天现场交，free 是免费课 */
export interface Course {
  id: number;
  title: string;
  /** 学完能接哪一类活（手艺分类） */
  field: string;
  field_name: string;
  teacher: string;
  teacher_intro: string;
  price: number;
  free: boolean;
  seats: number;
  enrolled: number;
  /** 还剩几个名额 */
  left: number;
  mode: 'offline' | 'online';
  mode_name: string;
  place: string;
  lesson_count: number;
  starts_at: string;
  /** 我报了 */
  mine: boolean;
  /** 开课前 2 小时截止报名，截止了 */
  closed: boolean;
  /** 开课前 24 小时以外，能自己取消 */
  can_cancel: boolean;
}
export interface CourseDetail extends Course {
  intro: string;
  /** 每节课讲什么 */
  lessons: string[];
}

export const listCourses = () => api<Course[]>(`${O}/courses`);
export const getCourse = (id: number) => api<CourseDetail>(`${O}/courses/${id}`);
export const enrollCourse = (id: number) => api<CourseDetail>(`${O}/courses/${id}/enroll`, { method: 'POST' });
export const cancelCourse = (id: number) => api<CourseDetail>(`${O}/courses/${id}/enroll`, { method: 'DELETE' });
