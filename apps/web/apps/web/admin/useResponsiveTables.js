import { useEffect } from 'react';

// Labels every cell from its column header, and stacks tables that would scroll sideways.
export function useResponsiveTables() {
	useEffect(() => {
		let frame = 0;
		const apply = () => {
			document.querySelectorAll('.adm-table').forEach((table) => {
				const heads = [...table.querySelectorAll(':scope > thead th')].map((th) => th.textContent.trim());
				table.querySelectorAll(':scope > tbody > tr').forEach((row) => {
					[...row.children].forEach((cell, i) => {
						if (heads[i]) cell.dataset.label = heads[i];
						if (cell.querySelector('form, ul')) cell.dataset.wide = '';
					});
				});
				const width = table.parentElement?.clientWidth || 0;
				table.classList.toggle('adm-stack', width < 720 || heads.length > 8 || (heads.length > 6 && width < 1000));
			});
		};
		const schedule = () => { cancelAnimationFrame(frame); frame = requestAnimationFrame(apply); };
		const observer = new MutationObserver(schedule);
		observer.observe(document.body, { childList: true, subtree: true });
		window.addEventListener('resize', schedule);
		schedule();
		return () => { observer.disconnect(); window.removeEventListener('resize', schedule); cancelAnimationFrame(frame); };
	}, []);
}
