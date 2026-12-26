#import <Foundation/Foundation.h>
#import <UserNotifications/UserNotifications.h>
#include <stdbool.h>

extern void planner_action(const char *, bool);
@interface PlannerDelegate : NSObject <UNUserNotificationCenterDelegate>
@end

@implementation PlannerDelegate
- (void)userNotificationCenter:(UNUserNotificationCenter *)center
       willPresentNotification:(UNNotification *)notification
         withCompletionHandler:(void (^)(UNNotificationPresentationOptions))done {
    done(UNNotificationPresentationOptionAlert | UNNotificationPresentationOptionSound);
}
- (void)userNotificationCenter:(UNUserNotificationCenter *)center
    didReceiveNotificationResponse:(UNNotificationResponse *)response
         withCompletionHandler:(void (^)(void))done {
    NSString *name = response.actionIdentifier;
    if ([name isEqualToString:@"dismiss"] || [name isEqualToString:@"snooze"])
        planner_action(response.notification.request.identifier.UTF8String, [name isEqualToString:@"snooze"]);
    done();
}
@end

static UNUserNotificationCenter *planner_center(void) {
    static PlannerDelegate *delegate;
    static dispatch_once_t once;
    UNUserNotificationCenter *center = UNUserNotificationCenter.currentNotificationCenter;
    dispatch_once(&once, ^{
        delegate = [PlannerDelegate new];
        center.delegate = delegate;
        NSArray *actions = @[
            [UNNotificationAction actionWithIdentifier:@"snooze" title:@"Snooze 10 min" options:0],
            [UNNotificationAction actionWithIdentifier:@"dismiss" title:@"Dismiss" options:0]
        ];
        UNNotificationCategory *category = [UNNotificationCategory categoryWithIdentifier:@"planner.task"
            actions:actions intentIdentifiers:@[] options:0];
        [center setNotificationCategories:[NSSet setWithObject:category]];
    });
    return center;
}

// These entry points run on a blocking pool, never the application main thread.
int planner_permission(bool ask) {
    @autoreleasepool {
        if (!NSBundle.mainBundle.bundleIdentifier) return -1;
        UNUserNotificationCenter *center = planner_center();
        dispatch_semaphore_t sem = dispatch_semaphore_create(0);
        __block int result = -1;
        if (ask) {
            [center requestAuthorizationWithOptions:UNAuthorizationOptionAlert | UNAuthorizationOptionSound
                completionHandler:^(BOOL granted, NSError *error) {
                    result = error ? -1 : (granted ? 1 : 2);
                    dispatch_semaphore_signal(sem);
                }];
        } else {
            [center getNotificationSettingsWithCompletionHandler:^(UNNotificationSettings *settings) {
                switch (settings.authorizationStatus) {
                    case UNAuthorizationStatusAuthorized: result = 1; break;
                    case UNAuthorizationStatusNotDetermined: result = 0; break;
                    default: result = 2; break;
                }
                dispatch_semaphore_signal(sem);
            }];
        }
        return dispatch_semaphore_wait(sem, dispatch_time(DISPATCH_TIME_NOW, (ask ? 60 : 3) * NSEC_PER_SEC)) ? -1 : result;
    }
}

int planner_submit(const char *ticket) {
    @autoreleasepool {
        UNMutableNotificationContent *content = [UNMutableNotificationContent new];
        content.title = @"Orbyn Planner";
        content.body = @"Task reminder";
        content.categoryIdentifier = @"planner.task";
        content.sound = UNNotificationSound.defaultSound;
        UNNotificationRequest *request = [UNNotificationRequest requestWithIdentifier:[NSString stringWithUTF8String:ticket]
            content:content trigger:nil];
        dispatch_semaphore_t sem = dispatch_semaphore_create(0);
        __block int accepted = 0;
        [planner_center() addNotificationRequest:request withCompletionHandler:^(NSError *error) {
            accepted = error ? 0 : 1;
            dispatch_semaphore_signal(sem);
        }];
        return dispatch_semaphore_wait(sem, dispatch_time(DISPATCH_TIME_NOW, 3 * NSEC_PER_SEC)) ? -1 : accepted;
    }
}

void planner_cancel(const char *ticket) {
    @autoreleasepool {
        NSArray *ids = @[[NSString stringWithUTF8String:ticket]];
        [planner_center() removePendingNotificationRequestsWithIdentifiers:ids];
        [planner_center() removeDeliveredNotificationsWithIdentifiers:ids];
    }
}
