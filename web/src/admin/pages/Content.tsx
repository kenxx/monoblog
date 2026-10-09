/** 内容管理入口；各面板分别负责分类、标签与导航页顺序。 */
import { useState } from 'react';
import { IconCategory, IconFileText, IconTags } from '@tabler/icons-react';
import { ManagementTabs } from '../components/ManagementPage';
import { CategoryPanel } from './content/CategoryPanel';
import { TagPanel } from './content/TagPanel';
import { NavPagePanel } from './content/NavPagePanel';

type Tab = 'categories' | 'tags' | 'pages';
const TABS = [
  { value: 'categories', label: '分类', icon: <IconCategory size={16} /> },
  { value: 'tags', label: '标签', icon: <IconTags size={16} /> },
  { value: 'pages', label: '导航页', icon: <IconFileText size={16} /> },
] as const;

export function ContentPage() {
  const [tab, setTab] = useState<Tab>('categories');
  const filters = <ManagementTabs label="内容类型" value={tab} options={TABS} onChange={setTab} />;
  if (tab === 'tags') return <TagPanel filters={filters} />;
  if (tab === 'pages') return <NavPagePanel filters={filters} />;
  return <CategoryPanel filters={filters} />;
}
