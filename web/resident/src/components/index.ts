// 居民端公共组件（B2-20 设计规范，用法见 web/resident/README.md）。各服务只从这里引用，不引用别的服务目录
export {
  ApGroup,
  ApRow,
  IosCheck,
  IosSegmented,
  type IosSelectOption,
  IosSelectSheet,
  IosSheet,
  IosSwitch,
} from './AppleControls';
export { Button } from './Button';
export { DateField } from './DateField';
export { Emoji } from './Emoji';
export { ErrorBoundary } from './ErrorBoundary';
export { FamilyGlassPicker, type FamilyOption } from './FamilyGlassPicker';
export { ComingSoon, Empty, ErrorState } from './feedback';
export { NavBar, StackBackContext, useStackBack, useTitle } from './NavBar';
export { PhotoPicker, type PhotoPickerState, type Shot, usePhotoPicker } from './PhotoPicker';
export { Pill } from './Pill';
export { extractPilotInfo, type PilotInfo, type PilotMeta, PilotNotice } from './PilotNotice';
export { type Photo, shrinkPhoto } from './photo';
export { SegmentedControl } from './SegmentedControl';
export { Sk, Skeleton, SkText, Spinner } from './Skeleton';
export { SourceBadge } from './SourceBadge';
export { ToastHost, useToast } from './Toast';
export { useLoad } from './useLoad';
export { AppleChipGroup } from './AppleChipGroup';
export { AppleDisclosure } from './AppleDisclosure';
export { AppleInfoLink } from './AppleControls';
export { AppleDateTimePicker } from './ApplePickers';
