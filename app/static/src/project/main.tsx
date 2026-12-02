import { mount } from '../shared/mount';
import { ProjectApp } from './ProjectApp';

const tab=new URLSearchParams(location.search).get('tab') as 'simulator' | 'ledger' | 'exposure' | 'setup' | null;
mount(<ProjectApp initialTab={tab ?? undefined} />);
