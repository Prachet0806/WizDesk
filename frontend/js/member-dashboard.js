
        // Task Search
        function handleTaskSearch(query, listId) {
            const searchTerm = query.toLowerCase();
            const container = document.getElementById(listId);
            const taskCards = container.querySelectorAll('.task-card');
            
            taskCards.forEach(card => {
                const title = card.querySelector('.task-title').textContent.toLowerCase();
                const desc = card.querySelector('.task-description').textContent.toLowerCase();
                
                if (title.includes(searchTerm) || desc.includes(searchTerm)) {
                    card.style.display = 'block';
                } else {
                    card.style.display = 'none';
                }
            });
        }

        // Countdown Timer Logic
        function getCountdown(deadline, progress) {
            if (!deadline || progress === 'completed') return null;
            const now = new Date();
            const target = new Date(deadline);
            const diff = target - now;
            
            if (diff <= 0) return "<span style='color: #dc3545;'>Overdue</span>";
            
            const hours = Math.floor(diff / (1000 * 60 * 60));
            const minutes = Math.floor((diff % (1000 * 60 * 60)) / (1000 * 60));
            
            if (hours >= 24) return null; 
            
            const color = document.body.classList.contains('dark-theme') ? '#ff6b6b' : '#f04438';
            return `<span style="color: ${color}; font-weight: 600;">${hours}h ${minutes}m remaining</span>`;
        }

        const NOTIFICATIONS_KEY = 'notifs_';
        let refreshInterval = null;
        let currentAction = null;
        let currentSubtaskId = null;
        let currentTaskTitle = null;

        // Track seen tasks to avoid duplicate notifications
        let lastAssignedSubtaskIds = new Set();
        let lastAvailableTaskIds = new Set();
        let lastActiveTaskIds = new Set();
        let lastCompletedTaskIds = new Set();
        let lastTransferRequests = [];

        function updateYellowDots() {
            const transferBadge = document.getElementById('transferBadge');
            const assignedBadge = document.getElementById('assignedTasksBadge');
            const newTasksBadge = document.getElementById('newTasksBadge');
            
            const unreadNotifs = notifications.filter(n => !n.read);
            
            // Check tab visibility
            const transferTabVisible = document.getElementById('team-transfer').style.display === 'block';
            const assignedTabVisible = document.getElementById('assigned-tasks').style.display === 'block';
            const newTasksTabVisible = document.getElementById('new-tasks').style.display === 'block';

            // Transfer Tab Dot
            if (transferBadge) {
                const hasUnreadTransfer = unreadNotifs.some(n => n.type === 'transfer');
                transferBadge.style.display = (!transferTabVisible && hasUnreadTransfer) ? 'inline-block' : 'none';
            }

            // Assigned Tasks Tab Dot
            if (assignedBadge) {
                const hasUnreadAssigned = unreadNotifs.some(n => n.type === 'assigned');
                assignedBadge.style.display = (!assignedTabVisible && hasUnreadAssigned) ? 'inline-block' : 'none';
            }

            // New Tasks Tab Dot
            if (newTasksBadge) {
                const hasUnreadAvailable = unreadNotifs.some(n => n.type === 'available');
                newTasksBadge.style.display = (!newTasksTabVisible && hasUnreadAvailable) ? 'inline-block' : 'none';
            }
        }

        // ===== INITIALIZATION =====
        document.addEventListener('DOMContentLoaded', async function() {
            try {
                currentUser = await WizDeskAPI.initialize('member');
                if (!currentUser) return;
            loadNotifications();
            initializeDashboard();
            await loadMemberData();
            startAutoRefresh();
            updateNotifUI();
            } catch (error) {showMessage(error.message, 'error');}
        });

        function initializeDashboard() {
            document.getElementById('userName').textContent = currentUser.name;
            const sidebarName = document.getElementById('sidebarUserName');
            if (sidebarName) sidebarName.textContent = currentUser.name;
            const sidebarAvatar = document.getElementById('sidebarAvatar');
            if (sidebarAvatar && currentUser.name) sidebarAvatar.textContent = currentUser.name.charAt(0).toUpperCase();
            document.getElementById('teamCodeDisplay').textContent = currentUser.team_code;

            // Navigation event listeners (V2 sidebar-item anchors)
            document.querySelectorAll('.sidebar-item').forEach(item => {
                item.addEventListener('click', function (e) {
                    e.preventDefault();
                    const tabId = this.getAttribute('data-tab');
                    showTab(tabId);
                });
            });

            // Logout with confirmation
            document.getElementById('logoutBtn').addEventListener('click', function () {
                showConfirmation(
                    'Confirm Logout',
                    'Are you sure you want to logout?',
                    'logout'
                );
            });

            // Confirmation modal handlers
            document.getElementById('confirmCancel').addEventListener('click', function () {
                closeModal('confirmationModal');
                resetConfirmation();
            });

            document.getElementById('confirmAction').addEventListener('click', function () {
                handleConfirmedAction();
            });
        }

        // ===== TAB MANAGEMENT =====
        function showTab(tabId) {
            // Hide all tabs
            document.querySelectorAll('.tab-content').forEach(tab => {
                tab.style.display = 'none';
            });
            document.querySelectorAll('.sidebar-item').forEach(li => {
                li.classList.remove('active');
            });

            // Show selected tab
            document.getElementById(tabId).style.display = 'block';
            updateYellowDots();
            document.querySelector(`[data-tab="${tabId}"]`).classList.add('active');

            // Hide notification badge if present
            if (tabId === 'active-tasks') {
                document.getElementById('activeTasksBadge').style.display = 'none';
            } else if (tabId === 'completed-tasks') {
                document.getElementById('completedTasksBadge').style.display = 'none';
            }

            // Load specific data for tabs
            switch (tabId) {
                case 'new-tasks':
                    loadNewTasks();
                    break;
                case 'assigned-tasks':
                    loadAssignedTasks();
                    break;
                case 'active-tasks':
                    loadActiveTasks();
                    break;
                case 'completed-tasks':
                    loadCompletedTasks();
                    break;
                case 'team-tasks':
                    loadTeamTasks();
                    break;
                case 'team-transfer':
                    loadTransferRequests();
                    break;
            }
        }

        function startAutoRefresh() {
            refreshInterval = WizDeskAPI.poll(async () => {
                await refreshCurrentUser('member');
                await forceRefreshAllTabs();
            });
        }

        // ===== OVERVIEW TAB FUNCTIONS =====
        async function loadMemberData() {
            try {
                // Load overview data with timeout
                const controller = new AbortController();
                const timeoutId = setTimeout(() => controller.abort(), 8000);

                const [myTasksResponse, teamTasksResponse] = await Promise.all([
                    fetch(`${API_BASE}/tasks/user/${currentUser.id}/subtasks/`, { signal: controller.signal }),
                    fetch(`${API_BASE}/tasks/team/${currentUser.team_code}/`, { signal: controller.signal })
                ]);
                
                // Also load transfer requests for notifications
                await loadTransferRequests();

                clearTimeout(timeoutId);

                if (!myTasksResponse.ok || !teamTasksResponse.ok) {
                    throw new Error('Failed to fetch data');
                }

                const myTasksData = await myTasksResponse.json();
                const teamTasksData = await teamTasksResponse.json();

                const myTasks = myTasksData.results || myTasksData;
                const teamTasks = teamTasksData.results || teamTasksData;

                // Process notifications
                checkNewTasks(myTasks, teamTasks);

                // Calculate available tasks count
                const availableTasksCount = calculateAvailableTasksCount(teamTasks);
                updateOverviewStats(myTasks, availableTasksCount);
                displayDueSoonTasks(myTasks);
                displayRecentTasks(myTasks);

                isInitialLoad = false;
                return {myTasks, teamTasks};

            } catch (error) {
                console.error('Error loading member data:', error);
                if (error.name === 'AbortError') {
                    showMessage('Request timeout - server is busy', 'error');
                } else {
                    showMessage('Failed to load dashboard data', 'error');
                }
            }
        }

        function checkNewTasks(myTasks, teamTasks) {
            // Check for new Active/Completed tasks for badges
            myTasks.forEach(task => {
                const progress = getCorrectProgress(task.progress);
                if (progress === 'in_progress' || progress === 'testing') {
                    if (!lastActiveTaskIds.has(task.id)) {
                        if (!isInitialLoad && document.getElementById('active-tasks').style.display !== 'block') {
                            document.getElementById('activeTasksBadge').style.display = 'inline-block';
                        }
                        lastActiveTaskIds.add(task.id);
                    }
                } else if (progress === 'completed') {
                    if (!lastCompletedTaskIds.has(task.id)) {
                        if (!isInitialLoad && document.getElementById('completed-tasks').style.display !== 'block') {
                            document.getElementById('completedTasksBadge').style.display = 'inline-block';
                        }
                        lastCompletedTaskIds.add(task.id);
                    }
                }
            });

            // 1. Check for New Assigned Tasks
            myTasks.forEach(task => {
                if (!lastAssignedSubtaskIds.has(task.id)) {
                    if (!isInitialLoad) {
                        showTaskNotification(
                            'New Task Assigned!',
                            `You've been assigned: ${escapeHtml(task.title)}`,
                            'assigned'
                        );
                    }
                    lastAssignedSubtaskIds.add(task.id);
                }
            });

            // 2. Check for New Available Team Tasks
            teamTasks.forEach(task => {
                if (task.subtasks) {
                    task.subtasks.forEach(subtask => {
                        const isAvailable = (subtask.status === 'available' || !subtask.assigned_to);
                        if (isAvailable && !lastAvailableTaskIds.has(subtask.id)) {
                            if (!isInitialLoad) {
                                showTaskNotification(
                                    'New Task Available!',
                                    `A new subtask is up for grabs in "${escapeHtml(task.title)}"`,
                                    'available'
                                );
                            }
                            lastAvailableTaskIds.add(subtask.id);
                        }
                    });
                }
            });
        }

        function showTaskNotification(title, message, type = 'assigned') {
            // Save to persistent inbox
            saveNotification(title, message, type);

            const notif = document.createElement('div');
            notif.className = `task-notification ${type}`;

            const icon = type === 'assigned' ? 'clipboard-list' : 'inbox';

            notif.innerHTML = `
                <div class="notif-icon"><i data-lucide="${icon}"></i></div>
                <div class="notif-content">
                    <span class="notif-title">${escapeHtml(title)}</span>
                    <span class="notif-msg">${escapeHtml(message)}</span>
                </div>
            `;

            notif.onclick = () => {
                notif.classList.add('closing');
                setTimeout(() => notif.remove(), 500);
            };

            notifContainer.appendChild(notif);

            // Auto-remove after 8 seconds
            setTimeout(() => {
                if (notif.parentElement) {
                    notif.classList.add('closing');
                    setTimeout(() => notif.remove(), 500);
                }
            }, 8000);
        }

        function calculateAvailableTasksCount(teamTasks) {
            let count = 0;
            teamTasks.forEach(task => {
                if (task.subtasks) {
                    count += task.subtasks.filter(subtask =>
                        subtask.status === 'available' ||
                        (subtask.assigned_to === currentUser.id && getCorrectProgress(subtask.progress) === 'not_started')
                    ).length;
                }
            });
            return count;
        }

        function updateOverviewStats(myTasks, availableTasksCount) {
            const totalAssigned = myTasks.length;
            const inProgressCount = myTasks.filter(task =>
                getCorrectProgress(task.progress) === 'in_progress' ||
                getCorrectProgress(task.progress) === 'testing'
            ).length;
            const completedCount = myTasks.filter(task => getCorrectProgress(task.progress) === 'completed').length;

            document.getElementById('totalAssigned').textContent = totalAssigned;
            document.getElementById('inProgressCount').textContent = inProgressCount;
            document.getElementById('completedCount').textContent = completedCount;
            document.getElementById('availableTasks').textContent = availableTasksCount;
        }

        function displayDueSoonTasks(tasks) {
            const container = document.getElementById('dueSoonTasks');

            // Filter: deadline <= now + 3 days, status != completed
            const now = new Date();
            const threeDaysFromNow = new Date();
            threeDaysFromNow.setDate(now.getDate() + 3);

            const dueSoon = tasks.filter(task => {
                if (!task.deadline || getCorrectProgress(task.progress) === 'completed') return false;
                const deadline = new Date(task.deadline);
                return deadline <= threeDaysFromNow && deadline >= now;
            }).sort((a, b) => new Date(a.deadline) - new Date(b.deadline));

            if (dueSoon.length === 0) {
                container.innerHTML = `
                    <div class="empty-state">
                        <div class="icon"><svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.5" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><circle cx="12" cy="13" r="8"/><path d="M12 9v4l3 2M5 2 2 5m14-3 3 3"/></svg></div>
                        <h3>No pressing deadlines</h3>
                        <p>You have no tasks due in the next 3 days</p>
                    </div>
                `;
                return;
            }

            container.innerHTML = dueSoon.map(task => {
                const displayProgress = getCorrectProgress(task.progress);
                const now = new Date();
                const deadlineDate = new Date(task.deadline);
                const daysLeft = Math.ceil((deadlineDate - now) / (1000 * 60 * 60 * 24));

                return `
                    <div class="task-card" style="border-left: 4px solid ${daysLeft <= 1 ? '#dc3545' : '#ffc107'}">
                        <div class="task-header">
                            <div>
                                <div class="task-title">${escapeHtml(task.task_title || task.title)} ${getCountdown(task.deadline, displayProgress) || ''}</div>
                                <div class="task-description">${escapeHtml(task.title)}</div>
                                <div style="font-size: 0.8rem; color: ${daysLeft <= 1 ? '#f04438' : '#666'}; margin-top: 5px; display: flex; align-items: center; gap: 4px;">
                                    <i data-lucide="calendar"></i> Due: ${deadlineDate.toLocaleString()}
                                </div>
                            </div>
                        </div>
                        
                        <div class="task-actions">
                            ${getActionButton(task.id, displayProgress, task.title, task.status, task.assigned_to)}
                            <button class="btn btn-sm btn-outline" onclick="viewTaskDetails('${task.id}')">
                                View Details
                            </button>
                        </div>
                    </div>
                `;
            }).join('');
        }

        function displayRecentTasks(tasks) {
            const container = document.getElementById('recentTasks');
            const recentTasks = tasks.slice(0, 3); // Show only 3 recent tasks

            if (recentTasks.length === 0) {
                container.innerHTML = `
                    <div class="empty-state">
                        <div class="icon"><i data-lucide="inbox"></i></div>
                        <h3>No tasks yet</h3>
                        <p>Your assigned tasks will appear here</p>
                    </div>
                `;
                return;
            }

            container.innerHTML = recentTasks.map(task => {
                const displayProgress = getCorrectProgress(task.progress);

                return `
                    <div class="task-card">
                        <div class="task-header">
                            <div>
                                <div class="task-title">${escapeHtml(task.task_title)}</div>
                                <div class="task-description">${escapeHtml(task.title)}</div>
                            </div>
                        </div>
                        
                        <div class="task-actions">
                            ${getActionButton(task.id, displayProgress, task.title, task.status, task.assigned_to)}
                            <button class="btn btn-sm btn-outline" onclick="viewTaskDetails('${task.id}')">
                                View Details
                            </button>
                        </div>
                    </div>
                `;
            }).join('');
        }

        // ===== NEW TASKS TAB FUNCTIONS =====
        async function loadNewTasks() {
            try {
                // Fetch all team tasks with their subtasks
                const response = await fetch(`${API_BASE}/tasks/team/${currentUser.team_code}/`);

                if (!response.ok) {
                    throw new Error('Failed to fetch tasks');
                }

                const data = await response.json();
                const tasks = data.results || data;
                displayNewTasks(tasks);
            } catch (error) {
                console.error('Error loading new tasks:', error);
                showMessage('Failed to load available tasks', 'error');

                const container = document.getElementById('newTasksList');
                container.innerHTML = `
                    <div class="empty-state">
                        <div class="icon"><i data-lucide="alert-triangle"></i></div>
                        <h3>Error Loading Tasks</h3>
                        <p>Unable to load available tasks. Please try again.</p>
                        <button class="btn btn-primary" onclick="loadNewTasks()" style="margin-top: 15px;">
                            Try Again
                        </button>
                    </div>
                `;
            }
        }

        function displayNewTasks(tasks) {
            const container = document.getElementById('newTasksList');

            // Filter tasks that have available subtasks
            const tasksWithAvailableSubtasks = tasks.filter(task =>
                task.subtasks && task.subtasks.some(subtask =>
                    subtask.status === 'available' ||
                    (subtask.assigned_to === currentUser.id && getCorrectProgress(subtask.progress) === 'not_started')
                )
            );

            if (tasksWithAvailableSubtasks.length === 0) {
                container.innerHTML = `
                    <div class="empty-state">
                        <div class="icon"><i data-lucide="party-popper"></i></div>
                        <h3>No new tasks available</h3>
                        <p>All tasks are currently assigned. Check back later!</p>
                    </div>
                `;
                return;
            }

            container.innerHTML = tasksWithAvailableSubtasks.map(task => {
                // Filter available subtasks for this task
                const availableSubtasks = task.subtasks.filter(subtask =>
                    subtask.status === 'available' ||
                    (subtask.assigned_to === currentUser.id && getCorrectProgress(subtask.progress) === 'not_started')
                );

                if (availableSubtasks.length === 0) return '';

                const progress = calculateTaskProgress(task);
                const overallStatus = getOverallStatus(task);

                return `
                    <div class="task-card">
                        <div class="task-header">
                            <div>
                                <div class="task-title">${escapeHtml(task.title || 'Untitled Task')}</div>
                                <div class="task-description">${escapeHtml(task.description || 'No description provided')}</div>
                            </div>
                            <div style="display: flex; flex-direction: column; align-items: flex-end; gap: 5px;">
                                <span class="priority-badge priority-${task.priority || 'medium'}">${escapeHtml(task.priority || 'medium')}</span>
                                <span class="status-badge status-${overallStatus}">${overallStatus.toUpperCase().replace('_', ' ')}</span>
                            </div>
                        </div>
                        
                        <div class="task-meta">
                            <div class="meta-item">
                                <span><i data-lucide="user"></i></span>
                                <span>Created by: ${escapeHtml(task.created_by_name || 'Unknown')}</span>
                            </div>
                            <div class="meta-item">
                                <span><i data-lucide="bar-chart-3"></i></span>
                                <span>Progress: ${progress}%</span>
                            </div>
                            <div class="meta-item">
                                <span><i data-lucide="hash"></i></span>
                                <span>Available Subtasks: ${availableSubtasks.length}</span>
                            </div>
                        </div>

                        <div class="progress-section">
                            <div class="progress-info">
                                <span>Team Progress</span>
                                <span>${progress}%</span>
                            </div>
                            <div class="progress-bar">
                                <div class="progress" style="width: ${progress}%"></div>
                            </div>
                        </div>

                        <div style="margin-top: 15px;">
                            <strong>Available Subtasks:</strong>
                            <div class="subtask-list">
                                ${availableSubtasks.map(subtask => {
                    const displayProgress = getCorrectProgress(subtask.progress);
                    const isAssignedToMe = subtask.assigned_to === currentUser.id;

                    let assignmentInfo = '';
                    if (subtask.assigned_to_name) {
                        assignmentInfo = `<span class="assignment-badge"><i data-lucide="user"></i> ${escapeHtml(subtask.assigned_to_name)}</span>`;
                        if (isAssignedToMe) {
                            assignmentInfo += ' (You)';
                        }
                    } else {
                        assignmentInfo = '<span class="badge badge-available">Available</span>';
                    }
                    const deadline = subtask.deadline 
                        ? new Date(subtask.deadline).toLocaleString() 
                        : 'No deadline';
                    const countdown = getCountdown(subtask.deadline);
                    
                    return `
                                        <div class="subtask-item">
                                            <div class="subtask-info">
                                                <div class="subtask-title">
                                                    ${escapeHtml(subtask.title || 'Untitled Subtask')} 
                                                    <span class="priority-badge priority-${subtask.priority || 'medium'}" style="font-size: 0.65rem; padding: 2px 6px;">${escapeHtml(subtask.priority || 'medium')}</span>
                                                    ${getCountdown(subtask.deadline, displayProgress) || ''}
                                                </div>
                                                <div class="subtask-description">${escapeHtml(subtask.description || 'No description')}</div>
                                            </div>
                                            <div style="display: flex; align-items: center; gap: 10px; flex-wrap: wrap;">
                                                <span style="font-size: 0.8rem; color: #666;">
                                                    ${assignmentInfo}
                                                </span>
                                                ${getActionButton(subtask.id, displayProgress, subtask.title, subtask.status, subtask.assigned_to)}
                                                <button class="btn btn-sm btn-outline" onclick="viewTaskDetails('${subtask.id}')">
                                                    Details
                                                </button>
                                            </div>
                                        </div>
                                    `;
                }).join('')}
                            </div>
                        </div>
                    </div>
                `;
            }).join('');
        }

        // ===== ASSIGNED TASKS TAB FUNCTIONS =====
        async function loadAssignedTasks() {
            try {
                const response = await fetch(`${API_BASE}/tasks/user/${currentUser.id}/subtasks/`);

                if (!response.ok) {
                    throw new Error('Failed to fetch assigned tasks');
                }

                const data = await response.json();
                const tasks = data.results || data;
                displayAssignedTasks(tasks);
            } catch (error) {
                console.error('Error loading assigned tasks:', error);
                showMessage('Failed to load assigned tasks', 'error');

                const container = document.getElementById('assignedTasksList');
                container.innerHTML = `
                    <div class="empty-state">
                        <div class="icon"><i data-lucide="alert-triangle"></i></div>
                        <h3>Error Loading Tasks</h3>
                        <p>Unable to load your assigned tasks. Please try again.</p>
                        <button class="btn btn-primary" onclick="loadAssignedTasks()" style="margin-top: 15px;">
                            Try Again
                        </button>
                    </div>
                `;
            }
        }

        function displayAssignedTasks(tasks) {
            const container = document.getElementById('assignedTasksList');

            if (tasks.length === 0) {
                container.innerHTML = `
                    <div class="empty-state">
                        <div class="icon"><i data-lucide="inbox"></i></div>
                        <h3>No tasks assigned</h3>
                        <p>You don't have any assigned tasks yet</p>
                    </div>
                `;
                return;
            }

            // Group tasks by main task
            const tasksByMainTask = Object.create(null);
            tasks.forEach(task => {
                if (!tasksByMainTask[task.task_id]) {
                    tasksByMainTask[task.task_id] = [];
                }
                tasksByMainTask[task.task_id].push(task);
            });

container.innerHTML = Object.entries(tasksByMainTask).map(([taskId, subtasks]) => {
                const mainTask = subtasks[0].task_title;
                return `
                    <div class="task-card">
                        <div class="task-header">
                            <div>
                                <div class="task-title">${escapeHtml(mainTask)}</div>
                                <div class="task-description">${escapeHtml(subtasks[0].task_description || 'No description')}</div>
                            </div>
                            <div style="display: flex; flex-direction: column; align-items: flex-end; gap: 5px;">
                                <span class="priority-badge priority-${subtasks[0].task_priority || 'medium'}">${escapeHtml(subtasks[0].task_priority || 'medium')}</span>
                                <span class="status-badge status-${getOverallProgress(subtasks)}">${getOverallProgress(subtasks).toUpperCase()}</span>
                            </div>
                        </div>
                        
                        <div class="subtask-list">
                            ${subtasks.map(subtask => {
                    const displayProgress = getCorrectProgress(subtask.progress);
                    return `
                                        <div class="subtask-item">
                                            <div class="subtask-info">
                                                <div class="subtask-title">${escapeHtml(subtask.title)} ${getCountdown(subtask.deadline, displayProgress) || ''}</div>
                                                <div class="subtask-description">${escapeHtml(subtask.description || 'No description')}</div>
                                            </div>
                                            <div style="display: flex; align-items: center; gap: 10px;">
                                                <span class="status-badge status-${displayProgress}">${getProgressDisplay(displayProgress)}</span>
                                                ${getActionButton(subtask.id, displayProgress, subtask.title, subtask.status, subtask.assigned_to)}
                                                <button class="btn btn-sm btn-outline" onclick="viewTaskDetails('${subtask.id}')">
                                                    Details
                                                </button>
                                            </div>
                                        </div>
                                    `;
                }).join('')}
                        </div>
                    </div>
                `;
            }).join('');
        }

        function getOverallProgress(subtasks) {
            if (subtasks.every(st => getCorrectProgress(st.progress) === 'completed')) return 'completed';
            if (subtasks.some(st => getCorrectProgress(st.progress) === 'in_progress' || getCorrectProgress(st.progress) === 'testing')) return 'in_progress';
            return 'not_started';
        }

        // ===== ACTIVE TASKS TAB FUNCTIONS =====
        async function loadActiveTasks() {
            try {
                const response = await fetch(`${API_BASE}/tasks/user/${currentUser.id}/subtasks/`);

                if (!response.ok) {
                    throw new Error('Failed to fetch tasks');
                }

                let data = await response.json();
                let tasks = data.results || data;

                displayActiveTasks(tasks);
            } catch (error) {
                console.error('Error loading active tasks:', error);
                showMessage('Failed to load active tasks', 'error');

                const container = document.getElementById('activeTasksList');
                container.innerHTML = `
                    <div class="empty-state">
                        <div class="icon"><i data-lucide="alert-triangle"></i></div>
                        <h3>Error Loading Tasks</h3>
                        <p>Unable to load active tasks. Please try again.</p>
                        <button class="btn btn-primary" onclick="loadActiveTasks()" style="margin-top: 15px;">
                            Try Again
                        </button>
                    </div>
                `;
            }
        }

        function displayActiveTasks(tasks) {
            const container = document.getElementById('activeTasksList');
            tasks = tasks.filter(task => ['in_progress', 'testing'].includes(getCorrectProgress(task.progress)));

            if (tasks.length === 0) {
                container.innerHTML = `
                    <div class="empty-state">
                        <div class="icon"><i data-lucide="zap"></i></div>
                        <h3>No active tasks</h3>
                        <p>You don't have any tasks in progress</p>
                    </div>
                `;
                return;
            }

            // Group tasks by main task
            const tasksByMainTask = Object.create(null);
            tasks.forEach(task => {
                if (!tasksByMainTask[task.task_id]) {
                    tasksByMainTask[task.task_id] = [];
                }
                tasksByMainTask[task.task_id].push(task);
            });

            container.innerHTML = Object.entries(tasksByMainTask).map(([taskId, subtasks]) => {
                const mainTask = subtasks[0].task_title;
                return `
                    <div class="task-card">
                        <div class="task-header">
                            <div>
                                <div class="task-title">${escapeHtml(mainTask)}</div>
                                <div class="task-description">${escapeHtml(subtasks[0].task_description || 'No description')}</div>
                            </div>
                            <span class="status-badge status-in-progress">IN PROGRESS</span>
                        </div>
                        
                        <div class="subtask-list">
                            ${subtasks.map(subtask => {
                    const displayProgress = getCorrectProgress(subtask.progress);
                    return `
                                    <div class="subtask-item">
                                        <div class="subtask-info">
                                            <div class="subtask-title">${escapeHtml(subtask.title)} ${getCountdown(subtask.deadline, displayProgress) || ''}</div>
                                            <div class="subtask-description">${escapeHtml(subtask.description || 'No description')}</div>
                                        </div>
                                        <div style="display: flex; align-items: center; gap: 10px;">
                                            <span class="status-badge status-${displayProgress}">${getProgressDisplay(displayProgress)}</span>
                                            ${getActionButton(subtask.id, displayProgress, subtask.title, subtask.status, subtask.assigned_to)}
                                            <button class="btn btn-sm btn-outline" onclick="viewTaskDetails('${subtask.id}')">
                                                Details
                                            </button>
                                        </div>
                                    </div>
                                `;
                }).join('')}
                        </div>
                    </div>
                `;
            }).join('');
        }

        // ===== COMPLETED TASKS TAB FUNCTIONS =====
        async function loadCompletedTasks() {
            try {
                const response = await fetch(`${API_BASE}/tasks/user/${currentUser.id}/subtasks/`);

                if (!response.ok) {
                    throw new Error('Failed to fetch tasks');
                }

                let data = await response.json();
                let tasks = data.results || data;
                displayCompletedTasks(tasks);
            } catch (error) {
                console.error('Error loading completed tasks:', error);
                showMessage('Failed to load completed tasks', 'error');

                const container = document.getElementById('completedTasksList');
                container.innerHTML = `
                    <div class="empty-state">
                        <div class="icon"><i data-lucide="alert-triangle"></i></div>
                        <h3>Error Loading Tasks</h3>
                        <p>Unable to load completed tasks. Please try again.</p>
                        <button class="btn btn-primary" onclick="loadCompletedTasks()" style="margin-top: 15px;">
                            Try Again
                        </button>
                    </div>
                `;
            }
        }

        function displayCompletedTasks(tasks) {
            const container = document.getElementById('completedTasksList');
            tasks = tasks.filter(task => getCorrectProgress(task.progress) === 'completed');

            if (tasks.length === 0) {
                container.innerHTML = `
                    <div class="empty-state">
                        <div class="icon"><i data-lucide="check-circle-2"></i></div>
                        <h3>No completed tasks</h3>
                        <p>You haven't completed any tasks yet</p>
                    </div>
                `;
                return;
            }

            // Group tasks by main task
            const tasksByMainTask = Object.create(null);
            tasks.forEach(task => {
                if (!tasksByMainTask[task.task_id]) {
                    tasksByMainTask[task.task_id] = [];
                }
                tasksByMainTask[task.task_id].push(task);
            });

            container.innerHTML = Object.entries(tasksByMainTask).map(([taskId, subtasks]) => {
                const mainTask = subtasks[0].task_title;
                return `
                    <div class="task-card completed">
                        <div class="task-header">
                            <div>
                                <div class="task-title">${escapeHtml(mainTask)}</div>
                                <div class="task-description">${escapeHtml(subtasks[0].task_description || 'No description')}</div>
                            </div>
                            <span class="status-badge status-completed">COMPLETED</span>
                        </div>
                        
                        <div class="subtask-list">
                            ${subtasks.map(subtask => `
                                <div class="subtask-item">
                                    <div class="subtask-info">
                                        <div class="subtask-title">${escapeHtml(subtask.title)}</div>
                                        <div class="subtask-description">${escapeHtml(subtask.description || 'No description')}</div>
                                    </div>
                                    <span class="status-badge status-completed">COMPLETED</span>
                                </div>
                            `).join('')}
                        </div>
                    </div>
                `;
            }).join('');
        }

        // ===== TEAM TASKS TAB FUNCTIONS =====
        async function loadTeamTasks() {
            try {
                console.log('Loading team tasks for team:', currentUser.team_code);

                const response = await fetch(`${API_BASE}/tasks/team/${currentUser.team_code}/`);

                if (!response.ok) {
                    throw new Error(`HTTP error! status: ${response.status}`);
                }

                const data = await response.json();
                const tasks = data.results || data;
                console.log('Team tasks response:', tasks);

                displayTeamTasks(tasks);

            } catch (error) {
                console.error('Error loading team tasks:', error);
                showMessage('Failed to load team tasks: ' + error.message, 'error');

                const container = document.getElementById('teamTasksList');
                container.innerHTML = `
                    <div class="empty-state">
                        <div class="icon"><i data-lucide="alert-triangle"></i></div>
                        <h3>Error Loading Team Tasks</h3>
                        <p>${escapeHtml(error.message)}</p>
                        <p style="font-size: 0.8rem; margin-top: 10px;">Team Code: ${escapeAttr(currentUser.team_code)}</p>
                        <button class="btn btn-primary" onclick="loadTeamTasks()" style="margin-top: 15px;">
                            Try Again
                        </button>
                    </div>
                `;
            }
        }

        function displayTeamTasks(tasks) {
            const container = document.getElementById('teamTasksList');

            if (!tasks || tasks.length === 0) {
                container.innerHTML = `
                    <div class="empty-state">
                        <div class="icon"><i data-lucide="users"></i></div>
                        <h3>No team tasks found</h3>
                        <p>Your team hasn't created any tasks yet, or there are no tasks assigned to your team.</p>
                        <p style="font-size: 0.8rem; margin-top: 10px;">Team: ${currentUser.team_code}</p>
                    </div>
                `;
                return;
            }

            container.innerHTML = tasks.map(task => {
                const progress = calculateTaskProgress(task);
                const overallStatus = getOverallStatus(task);

                return `
                    <div class="task-card">
                        <div class="task-header">
                            <div>
                                <div class="task-title">${escapeHtml(task.title || 'Untitled Task')}</div>
                                <div class="task-description">${escapeHtml(task.description || 'No description provided')}</div>
                            </div>
                            <span class="status-badge status-${overallStatus}">${overallStatus.toUpperCase().replace('_', ' ')}</span>
                        </div>
                        
                        <div class="task-meta">
                            <div class="meta-item">
                                <span><i data-lucide="user"></i></span>
                                <span>Created by: ${escapeHtml(task.created_by_name || 'Unknown')}</span>
                            </div>
                            <div class="meta-item">
                                <span><i data-lucide="bar-chart-3"></i></span>
                                <span>Progress: ${progress}%</span>
                            </div>
                            <div class="meta-item">
                                <span><i data-lucide="hash"></i></span>
                                <span>Total Subtasks: ${task.subtasks ? task.subtasks.length : 0}</span>
                            </div>
                        </div>

                        <div class="progress-section">
                            <div class="progress-info">
                                <span>Team Progress</span>
                                <span>${progress}%</span>
                            </div>
                            <div class="progress-bar">
                                <div class="progress" style="width: ${progress}%"></div>
                            </div>
                        </div>

                        ${task.subtasks && task.subtasks.length > 0 ? `
                        <div style="margin-top: 15px;">
                            <strong>Subtasks:</strong>
                            <div class="subtask-list">
                                ${task.subtasks.map(subtask => {
                    const displayProgress = getCorrectProgress(subtask.progress);
                    const isAssignedToMe = subtask.assigned_to === currentUser.id;

                    let assignmentInfo = '';
                    if (subtask.assigned_to_name) {
                        assignmentInfo = `<span class="assignment-badge"><i data-lucide="user"></i> ${escapeHtml(subtask.assigned_to_name)}</span>`;
                        if (isAssignedToMe) {
                            assignmentInfo += ' (You)';
                        }
                    } else {
                        assignmentInfo = '<span class="badge badge-available">Unassigned</span>';
                    }

                    return `
                                        <div class="subtask-item">
                                            <div class="subtask-info">
                                                <div class="subtask-title">${escapeHtml(subtask.title || 'Untitled Subtask')}</div>
                                                <div class="subtask-description">${escapeHtml(subtask.description || 'No description')}</div>
                                            </div>
                                            <div style="display: flex; align-items: center; gap: 10px; flex-wrap: wrap;">
                                                <span class="status-badge status-${displayProgress}">${getProgressDisplay(displayProgress)}</span>
                                                <span style="font-size: 0.8rem; color: var(--text-secondary);">
                                                    ${assignmentInfo}
                                                </span>
                                                ${getActionButton(subtask.id, displayProgress, subtask.title, subtask.status, subtask.assigned_to)}
                                                <button class="btn btn-sm btn-outline" onclick="viewTaskDetails('${subtask.id}')">
                                                    Details
                                                </button>
                                            </div>
                                        </div>
                                    `;
                }).join('')}
                            </div>
                        </div>
                        ` : '<p style="color: var(--text-secondary); text-align: center; padding: 20px;">No subtasks available for this task.</p>'}
                    </div>
                `;
            }).join('');
        }

        function calculateTaskProgress(task) {
            if (!task.subtasks || task.subtasks.length === 0) return 0;
            const completed = task.subtasks.filter(st => getCorrectProgress(st.progress) === 'completed').length;
            return Math.round((completed / task.subtasks.length) * 100);
        }

        function getOverallStatus(task) {
            if (!task.subtasks || task.subtasks.length === 0) return 'available';

            const allCompleted = task.subtasks.every(st => getCorrectProgress(st.progress) === 'completed');
            const someInProgress = task.subtasks.some(st =>
                getCorrectProgress(st.progress) === 'in_progress' ||
                getCorrectProgress(st.progress) === 'testing'
            );
            const someAssigned = task.subtasks.some(st =>
                st.assigned_to !== null && getCorrectProgress(st.progress) !== 'completed'
            );
            const someAvailable = task.subtasks.some(st => st.status === 'available');

            if (allCompleted) return 'completed';
            if (someInProgress) return 'in_progress';
            if (someAssigned) return 'assigned';
            if (someAvailable) return 'available';

            return 'available';
        }

        // ===== TASK MANAGEMENT FUNCTIONS =====
        function getActionButton(subtaskId, progress, taskTitle, status, assignedTo) {
            const displayProgress = getCorrectProgress(progress);
            const isAssignedToMe = assignedTo === currentUser.id;
            const isAvailable = status === 'available';

            // If task is completed, return nothing for action (status is already shown)
            if (displayProgress === 'completed') {
                return '';
            }

            // If task is assigned to someone else and not available
            if (assignedTo && !isAssignedToMe && !isAvailable) {
                return `<span class="status-badge status-assigned">${getProgressDisplay(displayProgress)}</span>`;
            }

            // If task is available for taking
            if (isAvailable && !assignedTo) {
                return `<button class="btn btn-take-task btn-sm" data-subtask-id="${escapeAttr(subtaskId)}" data-task-title="${escapeAttr(taskTitle)}" onclick="confirmTakeTaskFromEl(this)"><i data-lucide="check"></i> Take Task</button>`;
            }

            // If task is assigned to me
            if (isAssignedToMe) {
                switch (displayProgress) {
                    case 'not_started':
                    case 'assigned':
                        return `<button class="btn btn-warning btn-sm" data-subtask-id="${escapeAttr(subtaskId)}" data-task-title="${escapeAttr(taskTitle)}" onclick="confirmStartTaskFromEl(this)">Start Task</button>`;
                    case 'in_progress':
                    case 'testing':
                        return `<button class="btn btn-success btn-sm" data-subtask-id="${escapeAttr(subtaskId)}" data-task-title="${escapeAttr(taskTitle)}" onclick="confirmCompleteTaskFromEl(this)">Complete Task</button>`;
                    default:
                        return `<button class="btn btn-warning btn-sm" data-subtask-id="${escapeAttr(subtaskId)}" data-task-title="${escapeAttr(taskTitle)}" onclick="confirmStartTaskFromEl(this)">Start Task</button>`;
                }
            }

            // Default fallback
            return `<span class="status-badge status-${displayProgress}">${getProgressDisplay(displayProgress)}</span>`;
        }

        function confirmTakeTask(subtaskId, taskTitle) {
            showConfirmation(
                'Take Task',
                `Are you sure you want to take the task "${taskTitle}"? Once taken, other team members cannot claim it.`,
                'take_task',
                subtaskId,
                taskTitle
            );
        }

        function confirmStartTask(subtaskId, taskTitle) {
            showConfirmation(
                'Start Task',
                `Are you sure you want to start working on "${taskTitle}"?`,
                'start_task',
                subtaskId,
                taskTitle
            );
        }

        function confirmCompleteTask(subtaskId, taskTitle) {
            showConfirmation(
                'Complete Task',
                `Are you sure you want to mark "${taskTitle}" as completed?`,
                'complete_task',
                subtaskId,
                taskTitle
            );
        }

        // Secure wrappers: user-controlled titles travel via data-*
        // attributes (HTML-escaped at render) and are read from the DOM,
        // never interpolated into an inline JS string.
        function confirmTakeTaskFromEl(el) {
            confirmTakeTask(el.dataset.subtaskId, el.dataset.taskTitle);
        }
        function confirmStartTaskFromEl(el) {
            confirmStartTask(el.dataset.subtaskId, el.dataset.taskTitle);
        }
        function confirmCompleteTaskFromEl(el) {
            confirmCompleteTask(el.dataset.subtaskId, el.dataset.taskTitle);
        }

        function showConfirmation(title, message, action, subtaskId = null, taskTitle = null) {
            document.getElementById('confirmationTitle').textContent = title;
            document.getElementById('confirmationMessage').textContent = message;
            currentAction = action;
            currentSubtaskId = subtaskId;
            currentTaskTitle = taskTitle;
            showModal('confirmationModal');
        }

        function handleConfirmedAction() {
            switch (currentAction) {
                case 'take_task':
                    takeSubtask(currentSubtaskId);
                    break;
                case 'start_task':
                    startTask(currentSubtaskId);
                    break;
                case 'complete_task':
                    completeTask(currentSubtaskId);
                    break;
                case 'logout':
                    performLogout();
                    break;
            }
            closeModal('confirmationModal');
            resetConfirmation();
        }

        function resetConfirmation() {
            currentAction = null;
            currentSubtaskId = null;
            currentTaskTitle = null;
        }

        async function takeSubtask(subtaskId) {
            try {
                const response = await fetch(`${API_BASE}/tasks/subtask/${subtaskId}/take/`, {
                    method: 'POST',
                    headers: { 'Content-Type': 'application/json' },
                    body: JSON.stringify({
                        userId: currentUser.id
                    })
                });

                const result = await response.json();

                if (response.ok) {
                    showMessage('Task assigned to you successfully! You can now start working on it.', 'success');

                    // Force immediate refresh of all tabs
                    await forceRefreshAllTabs();
                } else {
                    showMessage(result.error, 'error');
                }
            } catch (error) {
                console.error('Error taking task:', error);
                showMessage('Failed to take task', 'error');
            }
        }

        async function startTask(subtaskId) {
            try {
                await updateTaskProgress(subtaskId, 'in_progress');
                showMessage('Task started successfully! Status: In Progress', 'success');

                // Force immediate refresh
                await forceRefreshAllTabs();
            } catch (error) {
                console.error('Error starting task:', error);
                showMessage('Failed to start task', 'error');
            }
        }

        async function completeTask(subtaskId) {
            try {
                await updateTaskProgress(subtaskId, 'completed');
                showMessage('Task completed successfully!', 'success');

                // Force immediate refresh
                await forceRefreshAllTabs();
            } catch (error) {
                console.error('Error completing task:', error);
                showMessage('Failed to complete task', 'error');
            }
        }

        async function updateTaskProgress(subtaskId, progress) {
            try {
                const response = await fetch(`${API_BASE}/tasks/subtask/${subtaskId}/progress/`, {
                    method: 'POST',
                    headers: { 'Content-Type': 'application/json' },
                    body: JSON.stringify({
                        progress: progress,
                        userId: currentUser.id
                    })
                });

                const result = await response.json();

                if (!response.ok) {
                    throw new Error(result.error || 'Failed to update progress');
                }

                return result;
            } catch (error) {
                console.error('Error updating progress:', error);
                throw error;
            }
        }

        // ===== TASK DETAILS FUNCTIONS =====
        async function viewTaskDetails(subtaskId) {
            try {
                // First try to get subtask details from the subtask endpoint
                let subtask;
                try {
                    const subtaskResponse = await fetch(`${API_BASE}/tasks/subtask/${subtaskId}/`);
                    if (subtaskResponse.ok) {
                        subtask = await subtaskResponse.json();
                    } else {
                        throw new Error('Subtask not found');
                    }
                } catch (error) {
                    // If subtask endpoint fails, get it from user's subtasks
                    const userTasksResponse = await fetch(`${API_BASE}/tasks/user/${currentUser.id}/subtasks/`);
                    const userTasksData = await userTasksResponse.json();
                    const userTasks = userTasksData.results || userTasksData;
                    subtask = userTasks.find(task => task.id == subtaskId);

                    if (!subtask) {
                        throw new Error('Task not found');
                    }
                }

                const displayProgress = getCorrectProgress(subtask.progress);

                document.getElementById('taskDetailsContent').innerHTML = `
                    <div class="task-detail-item">
                        <span class="task-detail-label">Main Task</span>
                        <div class="task-detail-value">${escapeHtml(subtask.task_title || subtask.title)}</div>
                    </div>
                    
                    <div class="task-detail-item">
                        <span class="task-detail-label">Subtask</span>
                        <div class="task-detail-value">${escapeHtml(subtask.title)}</div>
                    </div>
                    
                    <div class="task-detail-item">
                        <span class="task-detail-label">Description</span>
                        <div class="task-detail-value">${escapeHtml(subtask.description || 'No description provided')}</div>
                    </div>
                    
                    <div class="task-detail-item">
                        <span class="task-detail-label">Status & Priority</span>
                        <div class="task-detail-value" style="display: flex; gap: 10px;">
                            <span class="status-badge status-${subtask.status}">${getStatusDisplay(subtask.status)}</span>
                            <span class="priority-badge priority-${subtask.priority || 'medium'}">${escapeHtml((subtask.priority || 'medium').toUpperCase())}</span>
                        </div>
                    </div>
                    
                    <div class="task-detail-item">
                        <span class="task-detail-label">Progress</span>
                        <div class="task-detail-value">
                            <span class="status-badge status-${displayProgress}">${getProgressDisplay(displayProgress)}</span>
                        </div>
                    </div>

                    <div class="task-detail-item">
                        <span class="task-detail-label">Due Date & Time</span>
                        <div class="task-detail-value" style="color: #dc3545; font-weight: 600;">
                            ${subtask.deadline ? new Date(subtask.deadline).toLocaleString() : 'No deadline set'}
                        </div>
                    </div>
                    
                    <div class="task-detail-item">
                        <span class="task-detail-label">Assigned To</span>
                        <div class="task-detail-value">${escapeHtml(subtask.assigned_to_name || 'Not assigned')}</div>
                    </div>
                    
                    <div class="task-detail-item">
                        <span class="task-detail-label">Created</span>
                        <div class="task-detail-value">${new Date(subtask.created_at).toLocaleString()}</div>
                    </div>
                    
                    <div class="task-detail-item">
                        <span class="task-detail-label">Last Updated</span>
                        <div class="task-detail-value">${new Date(subtask.updated_at).toLocaleString()}</div>
                    </div>
                    
                    <div class="task-detail-item">
                        <div class="task-actions">
                            ${getActionButton(subtask.id, displayProgress, subtask.title, subtask.status, subtask.assigned_to)}
                        </div>
                    </div>
                `;

                showModal('taskDetailsModal');
            } catch (error) {
                console.error('Error loading task details:', error);
                showMessage('Failed to load task details', 'error');
            }
        }

        // ===== UTILITY FUNCTIONS =====
        function getCorrectProgress(progress) {
            if (!progress) return 'not_started';

            const progressMap = {
                'assigned': 'not_started',
                'taken': 'not_started',
                'not_started': 'not_started',
                'in_progress': 'in_progress',
                'testing': 'testing',
                'completed': 'completed'
            };

            return progressMap[progress] || 'not_started';
        }

        function getStatusDisplay(status) {
            const statusMap = {
                'available': 'AVAILABLE',
                'assigned': 'ASSIGNED',
                'taken': 'IN PROGRESS',
                'completed': 'COMPLETED'
            };
            return statusMap[status] || status.toUpperCase();
        }

        function getProgressDisplay(progress) {
            const progressMap = {
                'not_started': 'NOT STARTED',
                'assigned': 'NOT STARTED',
                'in_progress': 'IN PROGRESS',
                'testing': 'TESTING',
                'completed': 'COMPLETED'
            };
            return progressMap[progress] || progress.toUpperCase();
        }

        // Redraws every tab from one download of each list.
        async function forceRefreshAllTabs() {
            const tasks = await loadMemberData();
            if (!tasks) return; // loadMemberData already told the user.
            displayNewTasks(tasks.teamTasks);
            displayTeamTasks(tasks.teamTasks);
            displayAssignedTasks(tasks.myTasks);
            displayActiveTasks(tasks.myTasks);
            displayCompletedTasks(tasks.myTasks);
            // The lists were redrawn, so apply any typed search again.
            document.querySelectorAll('.search-input[onkeyup]').forEach(input => input.dispatchEvent(new Event('keyup')));
        }

        function performLogout() {
            WizDeskAPI.logout().catch(console.error);
        }

        // ===== EVENT LISTENERS =====
        window.onclick = function (event) {
            if (event.target.classList.contains('modal')) {
                event.target.style.display = 'none';
                resetConfirmation();
            }
        }

        window.addEventListener('beforeunload', function () {
            if (refreshInterval) {
                refreshInterval();
            }
        });
        // ===== TEAM TRANSFER FUNCTIONS =====
        async function requestTransfer() {
            const teamCode = document.getElementById('transferTeamCode').value.trim().toUpperCase();
            if (!teamCode) {
                showMessage('Please enter a team code', 'error');
                return;
            }

            showConfirmModal(
                'Confirm Transfer Request',
                `Are you sure you want to request a transfer to team "${teamCode}"?`,
                async () => {
                    const btn = document.getElementById('requestTransferBtn');
                    const originalText = btn.textContent;
                    btn.disabled = true;
                    btn.textContent = 'Processing...';

                    try {
                        const response = await fetch(`${API_BASE}/auth/transfer/request/`, {
                            method: 'POST',
                            headers: { 
                                'Content-Type': 'application/json',
                            },
                            body: JSON.stringify({ future_team_code: teamCode })
                        });

                        const result = await response.json();

                        if (response.ok) {
                            showMessage('Transfer request initiated successfully!', 'success');
                            document.getElementById('transferTeamCode').value = '';
                            loadTransferRequests();
                        } else {
                            showMessage(result.error || 'Failed to initiate transfer', 'error');
                        }
                    } catch (error) {
                        console.error('Error requesting transfer:', error);
                        showMessage('An error occurred. Please try again.', 'error');
                    } finally {
                        btn.disabled = false;
                        btn.textContent = originalText;
                    }
                }
            );
        }

        async function loadTransferRequests() {
            try {
                const response = await fetch(`${API_BASE}/auth/transfer/pending/`);
                if (!response.ok) throw new Error('Failed to fetch transfers');
                const data = await response.json();
                
                // Check for status changes in existing requests
                if (!isInitialLoad && lastTransferRequests.length > 0) {
                    data.forEach(req => {
                        const lastReq = lastTransferRequests.find(lr => lr.id === req.id);
                        if (lastReq && lastReq.status !== req.status) {
                            const title = 'Team Transfer Update';
                            const msg = `Your transfer to ${escapeHtml(req.future_team_name)} is now: ${escapeHtml(req.status.replace('_', ' '))}`;
                            showTaskNotification(title, msg, 'transfer');
                            if (req.status === 'APPROVED') {
                                refreshSessionAfterTransfer();
                            }
                        }
                    });
                }
                
                lastTransferRequests = data;
                displayTransferRequests(data);
                updateYellowDots();
            } catch (error) {
                console.error('Error loading transfers:', error);
            }
        }

        async function refreshSessionAfterTransfer() {
            try {
                const response = await fetch(`${API_BASE}/auth/me/`);
                if (!response.ok) throw new Error('Failed to refresh session');
                const freshUser = await response.json();
                currentUser = freshUser;
                localStorage.setItem('user', JSON.stringify(freshUser));
                showMessage('You have been moved to a new team!', 'success');
                setTimeout(() => window.location.reload(), 1500);
            } catch (error) {
                console.error('Error refreshing session after transfer:', error);
            }
        }

        function displayTransferRequests(requests) {
            const container = document.getElementById('transferRequestsList');
            if (requests.length === 0) {
                container.innerHTML = `
                    <div class="empty-state">
                        <div class="icon"><i data-lucide="scroll"></i></div>
                        <h3>No transfer history</h3>
                        <p>Your team transfer requests will appear here</p>
                    </div>
                `;
                return;
            }

            container.innerHTML = requests.map(req => {
                let statusClass = '';
                let statusText = '';
                
                switch(req.status) {
                    case 'PENDING_CURRENT': 
                        statusClass = 'status-assigned'; 
                        statusText = 'WAITING FOR CURRENT LEAD'; 
                        break;
                    case 'PENDING_FUTURE': 
                        statusClass = 'status-in-progress'; 
                        statusText = 'WAITING FOR FUTURE LEAD'; 
                        break;
                    case 'APPROVED': 
                        statusClass = 'status-available'; 
                        statusText = 'APPROVED'; 
                        break;
                    case 'REJECTED': 
                        statusClass = 'status-completed'; 
                        statusText = 'REJECTED'; 
                        break;
                }

                return `
                    <div class="task-card">
                        <div class="task-header">
                            <div>
                                <div class="task-title">Transfer to ${escapeHtml(req.future_team_name)} (${escapeHtml(req.future_team_code)})</div>
                                <div class="task-description">From ${escapeHtml(req.current_team_name)}</div>
                            </div>
                            <span class="status-badge ${statusClass}">${statusText}</span>
                        </div>
                        <div class="task-meta">
                            <div class="meta-item">
                                <span><i data-lucide="calendar"></i></span>
                                <span>Requested: ${new Date(req.created_at).toLocaleString()}</span>
                            </div>
                            ${req.current_lead_approved_at ? `
                            <div class="meta-item">
                                <span><i data-lucide="check-circle-2"></i></span>
                                <span>Current Lead Approved: ${new Date(req.current_lead_approved_at).toLocaleString()}</span>
                            </div>` : ''}
                        </div>
                    </div>
                `;
            }).join('');
        }
