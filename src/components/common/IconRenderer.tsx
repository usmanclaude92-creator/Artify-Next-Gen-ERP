import React from 'react';
import { NAV_ICONS } from './navIcons';

interface IconRendererProps {
  name: string;
  className?: string;
  size?: number;
}

/** Renders a lucide icon referenced by name in the navigation data. Unknown names fall back to a folder. */
export const IconRenderer: React.FC<IconRendererProps> = ({ name, className = 'w-5 h-5', size }) => {
  const IconComponent = NAV_ICONS[name] ?? NAV_ICONS.Folder;
  return <IconComponent className={className} size={size} />;
};
