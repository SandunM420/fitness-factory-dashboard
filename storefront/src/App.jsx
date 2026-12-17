import { useEffect, useState } from 'react';
import Layout from './components/Layout.jsx';
import HomePage from './pages/HomePage.jsx';
import CataloguePage from './pages/CataloguePage.jsx';
import InfoPage from './pages/InfoPage.jsx';
import ProductPage from './pages/ProductPage.jsx';
import CartPage from './pages/CartPage.jsx';
import CheckoutPage from './pages/CheckoutPage.jsx';
import AccountPage from './pages/AccountPage.jsx';
import { policyRoutes } from './content/policies.js';

const POLICY_PATHS = {
  ...Object.fromEntries(policyRoutes.map((name) => [`/${name}`, name])),
  '/refund-policy': 'returns',
};
import { addCartLine, CART_STORAGE_KEY, readCart, updateCartQuantity } from './cart.js';
import { categoryBySlug } from './data/categories.js';
import { getProducts } from './lib.js';
import { updateSeo } from './seo.js';

const readTheme = () => localStorage.getItem('ff-theme') === 'light' ? 'light' : 'dark';

export default function App() {
  const [path, setPath] = useState(window.location.pathname);
  const [theme, setThemeState] = useState(readTheme);
  const [products, setProducts] = useState([]);
  const [catalogueLoaded, setCatalogueLoaded] = useState(false);
  const [cart, setCart] = useState(() => readCart(localStorage));
  useEffect(() => { const onPop = () => setPath(window.location.pathname); window.addEventListener('popstate', onPop); return () => window.removeEventListener('popstate', onPop); }, []);
  useEffect(() => { document.getElementById('main')?.focus({ preventScroll: true }); window.scrollTo({ top: 0, behavior: 'auto' }); }, [path]);
  useEffect(() => { const controller = new AbortController(); getProducts(controller.signal).then(setProducts).catch(() => setProducts([])).finally(() => setCatalogueLoaded(true)); return () => controller.abort(); }, []);
  const setTheme = (next) => { document.documentElement.dataset.theme = next; localStorage.setItem('ff-theme', next); setThemeState(next); };
  const saveCart = (update) => setCart((current) => { const next = update(current); localStorage.setItem(CART_STORAGE_KEY, JSON.stringify(next)); localStorage.removeItem('ff-cart'); return next; });
  const addToCart = (item) => saveCart((current) => addCartLine(current, item));
  const updateQuantity = (key, quantity) => saveCart((current) => updateCartQuantity(current, key, quantity));
  const removeLine = (key) => saveCart((current) => updateCartQuantity(current, key, 0));
  const clearCart = () => saveCart(() => []);
  useEffect(() => { document.documentElement.dataset.theme = theme; }, [theme]);
  const category = path.startsWith('/category/') ? categoryBySlug.get(path.split('/')[2])?.name : undefined;
  const product = path.startsWith('/product/') ? products.find((item) => path.endsWith(`-${encodeURIComponent(item.itemCode)}`)) : undefined;
  useEffect(() => { updateSeo(path, product, category); }, [path, product, category]);
  let page;
  if (path === '/') page = <HomePage products={products} />;
  else if (path === '/products' || path === '/search') page = <CataloguePage products={products} />;
  else if (path.startsWith('/category/')) page = <CataloguePage products={products} category={category} />;
  else if (path.startsWith('/product/')) page = <ProductPage product={product} products={products} onAdd={addToCart} />;
  else if (path === '/cart') page = <CartPage cart={cart} products={products} catalogueLoaded={catalogueLoaded} onQuantity={updateQuantity} onRemove={removeLine} />;
  else if (path === '/checkout') page = <CheckoutPage cart={cart} products={products} onComplete={clearCart} />;
  else if (path === '/account') page = <AccountPage />;
  // /refund-policy is an alias for /returns: payment providers and their partner
  // banks look for a page by that name, and an existing link should not break.
  else if (POLICY_PATHS[path]) page = <InfoPage type={POLICY_PATHS[path]} />;
  else page = <InfoPage type="faq" />;
  return <Layout theme={theme} setTheme={setTheme} cartCount={cart.reduce((sum, item) => sum + item.quantity, 0)}>{page}</Layout>;
}
