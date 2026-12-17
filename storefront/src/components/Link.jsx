export default function Link({ href, children, className, onClick, target, ...props }) {
  return <a href={href} className={className} target={target} onClick={(event) => {
    // A link asking for a new tab is left to the browser; intercepting it would
    // navigate this tab instead and, from checkout, lose the filled-in form.
    if (!target && event.button === 0 && !event.metaKey && !event.ctrlKey && !event.shiftKey && href.startsWith('/')) {
      event.preventDefault(); window.history.pushState({}, '', href); window.dispatchEvent(new PopStateEvent('popstate'));
    }
    onClick?.(event);
  }} {...props}>{children}</a>;
}
