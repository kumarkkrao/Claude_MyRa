import { Home } from '@/components/Home';

// The same page as the home page, for signed-in people (who are taken from "/" to the app).
export const metadata = { title: 'About', alternates: { canonical: '/' } };

export default function Page() {
  return <Home />;
}
